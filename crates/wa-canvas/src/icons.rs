use crate::{invalid, Result};
use serde::Deserialize;
use std::{collections::BTreeMap, sync::OnceLock};
#[derive(Clone, Debug)]
pub struct Icon {
    pub id: String,
    pub name: String,
    pub body: String,
}
#[derive(Deserialize)]
struct SourceIcon {
    id: String,
    name: String,
    nodes: Vec<(String, BTreeMap<String, String>)>,
}
pub fn icon_catalog() -> &'static [Icon] {
    static ICONS: OnceLock<Vec<Icon>> = OnceLock::new();
    ICONS.get_or_init(|| {
        let source: Vec<SourceIcon> =
            serde_json::from_str(include_str!("../third_party/lucide/icons.json"))
                .expect("pinned static icon literal");
        source
            .into_iter()
            .map(|icon| {
                let mut body = String::new();
                for (tag, attributes) in icon.nodes {
                    assert!(
                        ["path", "circle", "ellipse", "rect", "line", "polyline", "polygon"]
                            .contains(&tag.as_str())
                    );
                    body.push('<');
                    body.push_str(&tag);
                    for (key, value) in attributes {
                        if key == "key" {
                            continue;
                        }
                        assert!([
                            "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "x2", "y1", "y2",
                            "width", "height", "points", "fillRule", "clipRule"
                        ]
                        .contains(&key.as_str()));
                        let key = match key.as_str() {
                            "fillRule" => "fill-rule",
                            "clipRule" => "clip-rule",
                            other => other,
                        };
                        body.push_str(&format!(" {key}=\"{}\"", crate::export::escape(&value)));
                    }
                    body.push_str("/>");
                }
                Icon {
                    id: icon.id,
                    name: icon.name,
                    body,
                }
            })
            .collect()
    })
}
pub fn icon_svg(id: &str) -> Result<String> {
    let icon = icon_catalog()
        .iter()
        .find(|icon| icon.id == id)
        .ok_or_else(|| invalid("고정 아이콘 catalog에없는 ID입니다"))?;
    Ok(format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" fill=\"none\" stroke=\"#202631\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\">{}</svg>",icon.body))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pinned_web_icon_catalog_generates_valid_nonexecutable_svg_and_keeps_source_notices() {
        assert_eq!(icon_catalog().len(), 12);
        for icon in icon_catalog() {
            let svg = icon_svg(&icon.id).unwrap();
            roxmltree::Document::parse(&svg).unwrap();
            assert!(!svg.contains("<script"));
            assert!(!svg.contains("href="));
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("third_party/lucide");
        let lock: serde_json::Value =
            serde_json::from_str(include_str!("../third_party/lucide/source-lock.json")).unwrap();
        use sha2::{Digest, Sha256};
        for (path, expected) in lock["files"].as_object().unwrap() {
            assert_eq!(
                format!(
                    "{:x}",
                    Sha256::digest(std::fs::read(root.join(path)).unwrap())
                ),
                expected.as_str().unwrap()
            );
        }
        assert!(include_str!("../third_party/lucide/LICENSE").contains("Cole Bemis"));
    }
}
