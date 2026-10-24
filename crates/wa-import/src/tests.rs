use super::*;
fn node(index: u32, parent: Option<u32>, tag: &str, x: f64, y: f64) -> LayoutNode {
    LayoutNode {
        index,
        parent,
        tag: tag.into(),
        title: format!("node-{index}"),
        text: if tag == "p" {
            "한글 텍스트".into()
        } else {
            String::new()
        },
        x,
        y,
        width: 100.,
        height: 50.,
        style: BTreeMap::new(),
        image: None,
        alt: None,
        svg: None,
    }
}
#[test]
fn nested_absolute_measurements_match_shared_layout() {
    let mut root = node(1, None, "div", 0., 0.);
    root.width = 500.;
    root.height = 400.;
    let mut svg = node(4, Some(2), "svg", 45., 75.);
    svg.svg=Some("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"100\" height=\"50\"><rect x=\"5\" y=\"8\" width=\"25\" height=\"20\"/></svg>".into());
    let report = layout(
        LayoutSnapshot {
            nodes: vec![
                root,
                node(2, Some(1), "div", 20., 30.),
                node(3, Some(2), "p", 35., 55.),
                svg,
            ],
            fonts: vec![],
            warnings: vec![],
        },
        "https://user:pass@example.test/page?secret=123",
        "#root",
    )
    .unwrap();
    let resolved = wa_canvas::layout_flattened(&report.objects).unwrap();
    let text = resolved.iter().find(|o| o.title == "node-3").unwrap();
    assert_eq!((text.x, text.y), (115., 135.));
    let svg = resolved.iter().find(|o| o.kind == "frame").unwrap();
    assert_eq!((svg.x, svg.y), (125., 155.));
    let path = resolved.iter().find(|o| o.kind == "path").unwrap();
    assert_eq!((path.x, path.y), (125., 155.));
    assert!(!serde_json::to_string(&report).unwrap().contains("secret"));
    assert!(!serde_json::to_string(&report).unwrap().contains("pass@"));
}
#[test]
fn html5_and_css_parser_remove_execution_and_collect_resources() {
    let prepared=prepare_html(r#"<!doctype html><style>@import url('nested.css') screen;@font-face{font-family:Demo;src:url(font.woff2)}.a{background:url(\"img.png\")}</style><div onclick=evil()><p>한글 &amp; text</p><img src=photo.jpg alt=설명><script>fetch('/secret')</script><input type=password value=secret></div>"#,"file:///approved/page.html").unwrap();
    assert!(!prepared.html.contains("fetch("));
    assert!(!prepared.html.contains("onclick"));
    assert!(!prepared.html.contains("secret"));
    assert!(prepared.html.contains("script-src 'none'"));
    assert!(prepared
        .resources
        .iter()
        .any(|r| r.url == "nested.css" && r.kind == ResourceKind::Css));
    assert!(prepared
        .resources
        .iter()
        .any(|r| r.url == "font.woff2" && r.kind == ResourceKind::Font));
    assert!(prepared.resources.iter().any(|r| r.url == "photo.jpg"));
    assert!(!prepared.warnings.is_empty());
}
#[test]
fn figma_bounds_and_source_survive_conversion() {
    let report=figma(&json!({"document":{"type":"FRAME","name":"root","absoluteBoundingBox":{"x":100,"y":200,"width":300,"height":200},"children":[{"id":"figma:1","type":"TEXT","name":"label","characters":"함께 편집","absoluteBoundingBox":{"x":130,"y":240,"width":80,"height":30},"style":{"fontSize":18,"fontFamily":"Inter","fontWeight":600},"effects":[{"type":"DROP_SHADOW"}]}]}})).unwrap();
    assert_eq!((report.objects[1].x, report.objects[1].y), (130., 240.));
    let resolved = wa_canvas::layout_flattened(&report.objects).unwrap();
    let label = resolved.iter().find(|o| o.text == "함께 편집").unwrap();
    assert_eq!((label.x, label.y), (130., 240.));
    assert_eq!(label.data["originalFigmaNode"]["id"], "figma:1");
    assert!(report.warnings.iter().any(|w| w.contains("effects")));
}
#[test]
fn fonts_extract_portable_url_and_keep_name() {
    let report = layout(
        LayoutSnapshot {
            nodes: vec![node(1, None, "p", 0., 0.)],
            fonts: vec![FontFace {
                family: "Demo".into(),
                src: "url(\"wa-import://asset/font\") format('woff2')".into(),
                weight: Some("400".into()),
                style: None,
            }],
            warnings: vec![],
        },
        "selected.html",
        "body",
    )
    .unwrap();
    assert_eq!(
        report.objects[1].data["font"]["url"],
        "wa-import://asset/font"
    );
}
