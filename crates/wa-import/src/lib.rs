//! Data-only import conversion. Device hosts own all paths, credentials and network requests.
mod figma;
mod html;
#[cfg(test)]
mod tests;
pub use figma::figma;
pub use html::{prepare_css, prepare_html, PreparedHtml, ResourceKind, ResourceRef};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use wa_core::Object;
pub const MAX_NODES: usize = 1000;
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Invalid(String),
}
pub type Result<T> = std::result::Result<T, Error>;
fn bad(message: &str) -> Error {
    Error::Invalid(message.into())
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub objects: Vec<Object>,
    pub source: String,
    pub warnings: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutNode {
    pub index: u32,
    pub parent: Option<u32>,
    pub tag: String,
    pub title: String,
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub style: BTreeMap<String, String>,
    pub image: Option<String>,
    pub alt: Option<String>,
    pub svg: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFace {
    pub family: String,
    pub src: String,
    pub weight: Option<String>,
    pub style: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutSnapshot {
    pub nodes: Vec<LayoutNode>,
    #[serde(default)]
    pub fonts: Vec<FontFace>,
    #[serde(default)]
    pub warnings: Vec<String>,
}
pub fn provenance(source: &str) -> String {
    if let Ok(mut url) = url::Url::parse(source) {
        if matches!(url.scheme(), "http" | "https") {
            url.set_query(None);
            url.set_fragment(None);
            let _ = url.set_username("");
            let _ = url.set_password(None);
            return url.to_string();
        }
    }
    std::path::Path::new(source)
        .file_name()
        .map(|v| v.to_string_lossy().into_owned())
        .unwrap_or_else(|| "사용자가 선택한 HTML".into())
}
fn object(kind: &str, title: &str, x: f64, y: f64, width: f64, height: f64, z: usize) -> Object {
    Object {
        id: uuid::Uuid::new_v4().to_string(),
        kind: kind.into(),
        title: title.chars().take(200).collect(),
        x,
        y,
        width: width.max(1.),
        height: height.max(1.),
        z: z as f64,
        color: "#ffffff00".into(),
        parent_id: None,
        text: String::new(),
        data: json!({}),
        content_version: 1,
    }
}
fn number(text: Option<&String>, default: f64) -> f64 {
    text.and_then(|v| v.trim_end_matches("px").parse::<f64>().ok())
        .filter(|v| v.is_finite())
        .unwrap_or(default)
}
fn color(value: &str) -> String {
    if let Ok(v) = wa_canvas::color_rgba(value, 1.) {
        format!(
            "#{:02x}{:02x}{:02x}{:02x}",
            (v[0] * 255.).round() as u8,
            (v[1] * 255.).round() as u8,
            (v[2] * 255.).round() as u8,
            (v[3] * 255.).round() as u8
        )
    } else {
        "#ffffff00".into()
    }
}
pub fn layout(snapshot: LayoutSnapshot, source: &str, selector: &str) -> Result<ImportReport> {
    if snapshot.nodes.len() > MAX_NODES {
        return Err(bad("한 번에 최대 1000개 요소를 변환합니다"));
    }
    let mut objects = Vec::new();
    let mut ids = HashMap::new();
    let mut warnings = snapshot.warnings;
    let source = provenance(source);
    for node in snapshot.nodes {
        if ![node.x, node.y, node.width, node.height]
            .iter()
            .all(|n| n.is_finite() && n.abs() <= 1_000_000.)
            || node.width < 1.
            || node.height < 1.
        {
            warnings.push(format!("{}: 숨김·범위 밖 요소를 제외했습니다", node.tag));
            continue;
        }
        if let Some(svg) = &node.svg {
            match wa_canvas::import_svg(svg) {
                Ok(mut report) => {
                    if let Some(first) = report.objects.first() {
                        let sx = node.width / first.width.max(1.);
                        let sy = node.height / first.height.max(1.);
                        let first_id = first.id.clone();
                        for child in &mut report.objects {
                            child.x = node.x + 80. + child.x * sx;
                            child.y = node.y + 80. + child.y * sy;
                            child.width *= sx;
                            child.height *= sy;
                            child.data["importSource"] = json!({"format":"html-static-svg","source":source,"selector":selector});
                            if child.id == first_id {
                                child.color = color(
                                    node.style
                                        .get("background-color")
                                        .map(String::as_str)
                                        .unwrap_or("transparent"),
                                );
                                child.data["importStyle"] = json!(node.style);
                                child.data["originalSvg"] = json!(svg);
                                child.parent_id = node.parent.and_then(|p| ids.get(&p).cloned());
                            }
                        }
                        ids.insert(node.index, first_id);
                        objects.extend(report.objects);
                        warnings.extend(report.warnings);
                        continue;
                    }
                }
                Err(_) => warnings.push(format!(
                    "{}: SVG 원문을 보존했습니다. 경로 변환을 확인하세요",
                    node.title
                )),
            }
        }
        let kind = if node.image.is_some() {
            "image"
        } else if !node.text.trim().is_empty() {
            "text"
        } else {
            "section"
        };
        let mut o = object(
            kind,
            &node.title,
            node.x + 80.,
            node.y + 80.,
            node.width,
            node.height,
            objects.len(),
        );
        o.parent_id = node.parent.and_then(|p| ids.get(&p).cloned());
        o.text = node.text.chars().take(65536).collect();
        o.color = color(
            node.style
                .get("background-color")
                .map(String::as_str)
                .unwrap_or("transparent"),
        );
        let foreground = color(
            node.style
                .get("color")
                .map(String::as_str)
                .unwrap_or("#202631"),
        );
        let size = number(node.style.get("font-size"), 14.).clamp(1., 512.);
        let line = number(node.style.get("line-height"), size * 1.4) / size;
        let weight = number(node.style.get("font-weight"), 400.).clamp(100., 900.);
        let radius = number(
            node.style
                .get("border-top-left-radius")
                .or_else(|| node.style.get("border-radius")),
            0.,
        );
        let opacity = number(node.style.get("opacity"), 1.).clamp(0., 1.);
        o.data = json!({"design":{"foreground":foreground,"opacity":opacity,"radius":radius,"typography":{"family":node.style.get("font-family").map(String::as_str).unwrap_or("sans-serif"),"size":size,"weight":weight,"lineHeight":line,"align":node.style.get("text-align").map(String::as_str).filter(|v|matches!(*v,"left"|"center"|"right")).unwrap_or("left")}},"importStyle":node.style,"importSource":{"format":"html-static","source":source,"tag":node.tag,"selector":selector}});
        if let Some(image) = node.image {
            o.data["url"] = json!(image);
        }
        if let Some(alt) = node.alt {
            o.data["alt"] = json!(alt);
        }
        if let Some(svg) = node.svg {
            o.data["originalSvg"] = json!(svg);
        }
        if o.data["importStyle"]["transform"]
            .as_str()
            .is_some_and(|s| s != "none")
        {
            warnings.push(format!(
                "{}: CSS transform을 측정 bounds로 변환했습니다",
                o.title
            ));
        }
        if o.data["importStyle"]["background-image"]
            .as_str()
            .is_some_and(|s| s != "none")
        {
            warnings.push(format!(
                "{}: CSS 배경 원문을 정적 스타일로 보존했습니다",
                o.title
            ));
        }
        ids.insert(node.index, o.id.clone());
        objects.push(o);
    }
    for face in snapshot.fonts {
        if objects.len() >= MAX_NODES {
            warnings.push("폰트 포함 1000개 노드 한도로 일부 폰트를 원문에만 보존했습니다".into());
            break;
        }
        if face.family.is_empty() {
            continue;
        }
        let font_url = prepare_css(&format!("@font-face{{src:{}}}", face.src), &source)?
            .resources
            .into_iter()
            .find(|r| r.kind == ResourceKind::Font)
            .map(|r| r.url);
        let Some(font_url) = font_url else {
            warnings.push(format!(
                "{}: 첨부 가능한 폰트 URL이 없어 이름만 보존했습니다",
                face.family
            ));
            continue;
        };
        let mut o = object("font", &face.family, 0., 0., 1., 1., objects.len());
        o.z = -1.;
        o.data = json!({"font":{"family":face.family,"url":font_url,"weight":face.weight,"style":face.style},"importSource":{"format":"html-static","source":source}});
        objects.push(o);
    }
    if objects.is_empty() {
        return Err(bad("선택한 범위에서 변환할 보이는 요소를 찾지 못했습니다"));
    }
    if objects.len() > MAX_NODES {
        return Err(bad(
            "SVG를 포함한 변환 노드가 1000개를 초과합니다. 선택 범위를 줄이세요",
        ));
    }
    warnings.push("정적 편집 레이어입니다. JavaScript 이벤트·로그인 세션·원본 반응형 규칙은 포함하지 않습니다".into());
    warnings.sort();
    warnings.dedup();
    Ok(ImportReport {
        objects,
        source,
        warnings,
    })
}
pub fn replace_strings(value: &mut Value, from: &str, to: &str) {
    match value {
        Value::String(s) => *s = s.replace(from, to),
        Value::Array(a) => {
            for v in a {
                replace_strings(v, from, to)
            }
        }
        Value::Object(o) => {
            for v in o.values_mut() {
                replace_strings(v, from, to)
            }
        }
        _ => {}
    }
}
