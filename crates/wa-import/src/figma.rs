use super::*;
pub fn figma(value: &Value) -> Result<ImportReport> {
    if serde_json::to_vec(value)
        .map_err(|_| bad("Figma JSON 형식 오류"))?
        .len()
        > 16 * 1024 * 1024
    {
        return Err(bad("Figma JSON은 최대 16MiB입니다"));
    }
    let mut objects = Vec::new();
    let mut warnings = Vec::new();
    fn walk(
        node: &Value,
        parent: Option<String>,
        objects: &mut Vec<Object>,
        warnings: &mut Vec<String>,
        depth: usize,
    ) -> Result<()> {
        if depth > 64 {
            return Err(bad("Figma 계층은 최대 64단계입니다"));
        }
        if objects.len() >= MAX_NODES {
            return Err(bad(
                "Figma 변환은 최대 1000개 노드입니다. 선택 레이어 JSON을 사용하세요",
            ));
        }
        let kind = node["type"].as_str().unwrap_or("UNKNOWN");
        let b = &node["absoluteBoundingBox"];
        let mut next_parent = parent.clone();
        if let (Some(x), Some(y), Some(w), Some(h)) = (
            b["x"].as_f64(),
            b["y"].as_f64(),
            b["width"].as_f64(),
            b["height"].as_f64(),
        ) {
            if [x, y, w, h]
                .iter()
                .all(|n| n.is_finite() && n.abs() <= 1_000_000.)
                && w > 0.
                && h > 0.
            {
                let target = if kind == "TEXT" {
                    "text"
                } else if matches!(
                    kind,
                    "FRAME" | "GROUP" | "COMPONENT" | "INSTANCE" | "SECTION"
                ) {
                    "section"
                } else {
                    "shape"
                };
                let title = node["name"].as_str().unwrap_or(kind);
                let mut o = object(target, title, x, y, w, h, objects.len());
                o.parent_id = parent;
                o.text = node["characters"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(65536)
                    .collect();
                let fill = node["fills"].as_array().and_then(|f| {
                    f.iter()
                        .find(|f| f["type"] == "SOLID" && f["color"].is_object())
                });
                if let Some(fill) = fill {
                    let c = &fill["color"];
                    let channel = |name: &str| c[name].as_f64().unwrap_or(0.).clamp(0., 1.);
                    let a = fill["opacity"]
                        .as_f64()
                        .or_else(|| c["a"].as_f64())
                        .unwrap_or(1.)
                        .clamp(0., 1.);
                    o.color = format!(
                        "#{:02x}{:02x}{:02x}{:02x}",
                        (channel("r") * 255.).round() as u8,
                        (channel("g") * 255.).round() as u8,
                        (channel("b") * 255.).round() as u8,
                        (a * 255.).round() as u8
                    );
                }
                let style = &node["style"];
                let size = style["fontSize"].as_f64().unwrap_or(14.).clamp(1., 512.);
                let weight = style["fontWeight"].as_f64().unwrap_or(400.);
                let line = style["lineHeightPx"].as_f64().unwrap_or(size * 1.4);
                let mut original = node.clone();
                if let Some(map) = original.as_object_mut() {
                    map.remove("children");
                }
                o.data = json!({"design":{"opacity":node["opacity"].as_f64().unwrap_or(1.).clamp(0.,1.),"radius":node["cornerRadius"].as_f64().unwrap_or(0.),"typography":{"family":style["fontFamily"].as_str().unwrap_or("sans-serif"),"size":size,"weight":weight,"lineHeight":line/size}},"importStyle":{"font-family":style["fontFamily"],"font-size":format!("{size}px"),"font-weight":weight,"line-height":format!("{line}px")},"importSource":{"format":"figma-api-json","nodeId":node["id"],"type":kind},"originalFigmaNode":original});
                if kind == "ELLIPSE" {
                    o.data["shape"] = json!("ellipse");
                }
                if node["clipsContent"] == true {
                    o.data["importStyle"]["overflow"] = json!("hidden");
                }
                for key in [
                    "effects",
                    "strokes",
                    "vectorPaths",
                    "fillGeometry",
                    "strokeGeometry",
                    "boundVariables",
                    "componentProperties",
                    "componentPropertyReferences",
                    "interactions",
                    "characterStyleOverrides",
                    "styleOverrideTable",
                    "rectangleCornerRadii",
                ] {
                    if node.get(key).is_some_and(|v| {
                        !v.is_null()
                            && v.as_array().is_none_or(|a| !a.is_empty())
                            && v.as_object().is_none_or(|o| !o.is_empty())
                    }) {
                        warnings.push(format!(
                            "{title}: {key}는 원문에 보존했습니다. 자동 변환 범위를 확인하세요"
                        ));
                    }
                }
                if node["layoutMode"].as_str().is_some_and(|v| v != "NONE") {
                    warnings.push(format!("{title}: auto layout을 고정 bounds로 변환했습니다"));
                }
                if node["rotation"].as_f64().is_some_and(|v| v != 0.) {
                    warnings.push(format!("{title}: 회전은 측정된 bounds만 유지합니다"));
                }
                if node["fills"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|f| f["type"] != "SOLID"))
                {
                    warnings.push(format!("{title}: 이미지·그라디언트 fill은 원문을 보존했으며 별도 자산이 필요합니다"));
                }
                if !matches!(
                    kind,
                    "FRAME" | "GROUP" | "TEXT" | "RECTANGLE" | "ELLIPSE" | "SECTION"
                ) {
                    warnings.push(format!("{kind}: 일반 편집 레이어로 변환했습니다. 컴포넌트 연결·고급 효과는 원문과 비교하세요"));
                }
                next_parent = Some(o.id.clone());
                objects.push(o);
            }
        }
        if let Some(children) = node["children"].as_array() {
            for child in children {
                walk(child, next_parent.clone(), objects, warnings, depth + 1)?;
            }
        }
        Ok(())
    }
    if value["document"].is_object() {
        walk(&value["document"], None, &mut objects, &mut warnings, 0)?;
    } else if let Some(nodes) = value["nodes"].as_object() {
        for node in nodes.values() {
            walk(&node["document"], None, &mut objects, &mut warnings, 0)?;
        }
    } else {
        walk(value, None, &mut objects, &mut warnings, 0)?;
    }
    if objects.is_empty() {
        return Err(bad("Figma REST/선택 레이어 JSON에 변환 가능한 bounds가 없습니다. .fig 바이너리는 지원하지 않습니다"));
    }
    warnings.push("Figma의 bounds·계층·텍스트·첫 solid fill·폰트 이름을 변환했습니다. 원본 바이너리·실행·컴포넌트 연결을 재현하지 않습니다".into());
    if objects.iter().any(|o| !o.text.is_empty()) {
        warnings.push("Figma JSON에는 폰트 파일이 없습니다. 같은 폰트를 별도로 첨부하거나 대체 폰트를 확인하세요".into());
    }
    warnings.sort();
    warnings.dedup();
    Ok(ImportReport {
        objects,
        source: "Figma REST JSON".into(),
        warnings,
    })
}
