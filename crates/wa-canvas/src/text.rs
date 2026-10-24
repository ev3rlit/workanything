//! CSS-compatible document text box contracts, independent of font IO/shaping.
use crate::{number, ResolvedObject};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextSpec {
    pub id: String,
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub family: String,
    pub size: f32,
    pub weight: u16,
    pub line_height: Option<f32>,
    pub align: String,
    pub vertical: String,
    pub foreground: String,
    pub design: bool,
    /// CSS overflow-wrap:anywhere; plain shape/emoji retain normal word wrap.
    pub anywhere: bool,
    pub clip: [f64; 4],
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TextLine {
    pub text: String,
    pub x: f32,
    pub y: f32,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TextLayout {
    pub lines: Vec<TextLine>,
    pub truncated: bool,
}
fn is_design(object: &wa_core::Object) -> bool {
    matches!(
        object.kind.as_str(),
        "frame" | "component" | "instance" | "path" | "icon" | "slot"
    ) || object.data["design"].is_object()
        || object.data["importStyle"].is_object()
}
fn styles(node: &wa_core::Object, inherited: &Value) -> Value {
    let mut style = inherited.clone();
    let imported = &node.data["importStyle"];
    for (key, css) in [
        ("family", "font-family"),
        ("align", "text-align"),
        ("foreground", "color"),
    ] {
        if let Some(value) = imported[css].as_str() {
            style[key] = json!(value);
        }
    }
    if let Some(size) = imported["font-size"]
        .as_str()
        .and_then(|value| value.trim_end_matches("px").parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 0.)
    {
        style["size"] = json!(size);
    }
    if let Some(weight) = imported["font-weight"].as_str() {
        if let Some(weight) = match weight {
            "bold" => Some(700.),
            "normal" => Some(400.),
            _ => weight.parse::<f64>().ok(),
        } {
            style["weight"] = json!(weight);
        }
    }
    if let Some(line) = imported["line-height"].as_str() {
        if line == "normal" {
            style["lineHeight"] = Value::Null;
            style["lineHeightPx"] = Value::Null;
        } else if let Ok(value) = line.trim_end_matches("px").parse::<f64>() {
            if line.ends_with("px") {
                style["lineHeightPx"] = json!(value);
                style["lineHeight"] = Value::Null;
            } else {
                style["lineHeight"] = json!(value);
                style["lineHeightPx"] = Value::Null;
            }
        }
    }
    if let Some(typography) = node.data["design"]["typography"].as_object() {
        for (key, value) in typography {
            style[key] = value.clone();
            if key == "lineHeight" {
                style["lineHeightPx"] = Value::Null;
            }
        }
    }
    if let Some(foreground) = node.data["design"]["foreground"].as_str() {
        style["foreground"] = json!(foreground);
    }
    style
}
pub(crate) fn attach_specs(roots: &mut [ResolvedObject]) {
    fn visit(node: &mut ResolvedObject, context: bool, inherited: &Value) {
        let object = &mut node.object;
        let context = context || is_design(object);
        let style = styles(object, inherited);
        let kind = if object.kind == "instance" {
            object.data["__resolvedKind"].as_str().unwrap_or("frame")
        } else {
            &object.kind
        };
        let eligible = matches!(kind, "text" | "sticky" | "emoji" | "shape" | "slot")
            || (context && matches!(kind, "code" | "markdown"));
        if eligible {
            let (x, y, width, height, size, line_height, align, vertical, foreground, family) =
                if kind == "slot" {
                    (
                        0.,
                        0.,
                        object.width,
                        object.height,
                        11.,
                        style["lineHeight"].as_f64(),
                        "center",
                        "center",
                        "#75638d",
                        style["family"].as_str().unwrap_or("sans-serif"),
                    )
                } else if context {
                    let padding = if kind == "sticky" { 14. } else { 0. };
                    let size = if kind == "emoji"
                        && object.data["design"]["typography"]["size"].is_null()
                    {
                        48.
                    } else {
                        number(&style["size"], 13.)
                    };
                    (
                        padding,
                        padding,
                        (object.width - padding * 2.).max(0.),
                        (object.height - padding * 2.).max(0.),
                        size,
                        style["lineHeightPx"]
                            .as_f64()
                            .map(|px| px / size)
                            .or_else(|| style["lineHeight"].as_f64()),
                        style["align"].as_str().unwrap_or("left"),
                        "top",
                        style["foreground"].as_str().unwrap_or("#202631"),
                        if kind == "code" {
                            "monospace"
                        } else {
                            style["family"].as_str().unwrap_or("sans-serif")
                        },
                    )
                } else if kind == "emoji" {
                    (
                        0.,
                        30.,
                        object.width,
                        (object.height - 30.).max(0.),
                        64.,
                        None,
                        "center",
                        "center",
                        "#283142",
                        "sans-serif",
                    )
                } else if kind == "shape" {
                    (
                        16.,
                        16.,
                        (object.width - 32.).max(0.),
                        (object.height - 32.).max(0.),
                        13.,
                        None,
                        "center",
                        "center",
                        "#283142",
                        "sans-serif",
                    )
                } else if kind == "sticky" {
                    (
                        18.,
                        44.,
                        (object.width - 36.).max(0.),
                        (object.height - 58.).max(0.),
                        16.,
                        Some(1.7),
                        "left",
                        "top",
                        "#4b401a",
                        "sans-serif",
                    )
                } else {
                    (
                        15.,
                        45.,
                        (object.width - 30.).max(0.),
                        (object.height - 60.).max(0.),
                        14.,
                        Some(1.75),
                        "left",
                        "top",
                        "#283142",
                        "sans-serif",
                    )
                };
            let clip = if context {
                [0., 0., object.width, object.height]
            } else if kind == "shape" {
                [
                    1.,
                    1.,
                    (object.width - 1.).max(1.),
                    (object.height - 1.).max(1.),
                ]
            } else if kind == "text" {
                [
                    1.,
                    31.,
                    (object.width - 1.).max(1.),
                    (object.height - 1.).max(31.),
                ]
            } else {
                [0., 30., object.width, object.height]
            };
            let spec = TextSpec {
                id: object.id.clone(),
                text: if kind == "slot" {
                    if node.children.is_empty() {
                        format!(
                            "슬롯 · {}",
                            object.data["design"]["slot"]["name"]
                                .as_str()
                                .unwrap_or(&object.title)
                        )
                    } else {
                        String::new()
                    }
                } else if !context && kind == "emoji" {
                    object
                        .text
                        .split([' ', '\t', '\n', '\r', '\x0c'])
                        .filter(|value| !value.is_empty())
                        .collect::<Vec<_>>()
                        .join(" ")
                } else {
                    object.text.clone()
                },
                x,
                y,
                width,
                height,
                family: family.into(),
                size: size.clamp(1., 1000.) as f32,
                weight: number(&style["weight"], 400.).clamp(1., 1000.) as u16,
                line_height: line_height.map(|ratio| ratio.clamp(0.1, 10.) as f32),
                align: align.into(),
                vertical: vertical.into(),
                foreground: foreground.into(),
                design: context,
                anywhere: context || !matches!(kind, "shape" | "emoji"),
                clip,
            };
            object.data["__nativeTextSpec"] = serde_json::to_value(spec).unwrap();
        }
        for child in &mut node.children {
            visit(child, context, &style);
        }
    }
    for root in roots {
        visit(
            root,
            false,
            &json!({"family":"sans-serif","size":13,"weight":400,"foreground":"#202631","align":"left"}),
        );
    }
}
pub fn text_specs(
    objects: &[wa_core::Object],
    previews: &[wa_core::Object],
) -> crate::Result<Vec<TextSpec>> {
    let (roots, _) = crate::export::prepare_roots_with_previews(objects, previews)?;
    fn collect(node: &ResolvedObject, out: &mut Vec<TextSpec>) {
        if node.object.data["hidden"] == true {
            return;
        }
        if let Ok(spec) = serde_json::from_value(node.object.data["__nativeTextSpec"].clone()) {
            out.push(spec);
        }
        for child in &node.children {
            collect(child, out);
        }
    }
    let mut output = Vec::new();
    for root in &roots {
        collect(root, &mut output);
    }
    Ok(output)
}
