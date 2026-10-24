use crate::*;
use serde_json::json;
use wa_core::{Object, Operation};
fn object(id: &str, kind: &str, x: f64, y: f64, w: f64, h: f64, data: serde_json::Value) -> Object {
    Object {
        id: id.into(),
        kind: kind.into(),
        title: id.into(),
        x,
        y,
        width: w,
        height: h,
        z: 0.,
        color: "#ffffff".into(),
        parent_id: None,
        text: String::new(),
        data,
        content_version: 1,
    }
}
fn child(mut value: Object, parent: &str) -> Object {
    value.parent_id = Some(parent.into());
    value
}
#[test]
fn explicit_flatten_and_detach_keep_live_review_maps_and_archive_original_source() {
    fn command(operations: Vec<Operation>) -> wa_core::Command {
        wa_core::Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: "canvas-conversion".into(),
            expected_revision: None,
            operations,
        }
    }
    let mut script = object(
        "script-root",
        "script",
        0.,
        0.,
        200.,
        100.,
        json!({"script":{"namespace":"workanything.script.v1","inputs":{},"values":{}},"opaque":{"namespace":"foreign","value":"한글🙂"}}),
    );
    script.text = "(inputs,canvas)=>[]".into();
    let (state, _, canonical) =
        wa_core::command(&[], &command(vec![Operation::Create { object: script }])).unwrap();
    let original = &canonical[0];
    let nodes = vec![object("generated", "shape", 0., 0., 30., 20., json!({}))];
    let operations = flatten_script(original, &nodes).unwrap();
    assert!(!operations.iter().any(|op| match op {
        Operation::Delete { id } => id == &original.id,
        Operation::Create { object } => object.id == original.id,
        _ => false,
    }));
    let (flattened, _, objects) = wa_core::command(&state, &command(operations)).unwrap();
    assert_eq!(
        wa_core::review_type_ids(&state).unwrap().get(&original.id),
        wa_core::review_type_ids(&flattened)
            .unwrap()
            .get(&original.id)
    );
    let frame = objects
        .iter()
        .find(|object| object.id == original.id)
        .unwrap();
    assert_eq!(frame.kind, "frame");
    assert_eq!(frame.data["scriptArchive"]["source"], original.text);
    assert_eq!(frame.data["opaque"], original.data["opaque"]);
    let definition = object(
        "definition",
        "component",
        0.,
        0.,
        80.,
        60.,
        json!({"design":{"rotation":30}}),
    );
    let instance = object(
        "instance-root",
        "instance",
        100.,
        100.,
        80.,
        60.,
        json!({"instance":{"sourceId":"definition","overrides":{},"foreignOriginal":"literal"},"opaque":{"namespace":"foreign","value":"keep"},"__resolvedTheme":{"namespace":"opaque-value"}}),
    );
    let (state, _, canonical) = wa_core::command(
        &[],
        &command(vec![
            Operation::Create { object: definition },
            Operation::Create { object: instance },
        ]),
    )
    .unwrap();
    let original = canonical
        .iter()
        .find(|object| object.id == "instance-root")
        .unwrap();
    let operations = detach_instance(&canonical, &original.id).unwrap();
    assert!(!operations
        .iter()
        .any(|op| matches!(op, Operation::Delete { .. })));
    let (detached, _, objects) = wa_core::command(&state, &command(operations)).unwrap();
    assert_eq!(
        wa_core::review_type_ids(&state).unwrap().get(&original.id),
        wa_core::review_type_ids(&detached)
            .unwrap()
            .get(&original.id)
    );
    let frame = objects
        .iter()
        .find(|object| object.id == original.id)
        .unwrap();
    assert_eq!(frame.kind, "frame");
    let archived: Object =
        serde_json::from_value(frame.data["instanceArchive"]["source"].clone()).unwrap();
    assert_eq!(
        serde_json::to_value(archived).unwrap(),
        serde_json::to_value(original).unwrap()
    );
    assert_eq!(frame.data["opaque"], original.data["opaque"]);
    assert_eq!(
        frame.data["__resolvedTheme"],
        original.data["__resolvedTheme"]
    );
}
#[test]
fn text_specs_keep_web_padding_typography_inheritance_and_own_overflow_clip() {
    let mut frame = object(
        "frame",
        "frame",
        0.,
        0.,
        300.,
        300.,
        json!({"design":{"typography":{"family":"Team Font","size":20,"weight":700,"lineHeight":1.4},"foreground":"#ff0000"}}),
    );
    frame.text = "".into();
    let mut text = child(object("text", "text", 0., 0., 70., 40., json!({})), "frame");
    text.text = "wrap words".into();
    let mut sticky = child(
        object("sticky", "sticky", 0., 60., 100., 100., json!({})),
        "frame",
    );
    sticky.text = "note".into();
    let mut plain = object("plain", "text", 400., 0., 100., 100., json!({}));
    plain.text = "plain".into();
    let mut note = object("note", "sticky", 400., 100., 100., 100., json!({}));
    note.text = "note".into();
    let mut code = child(
        object("code", "code", 0., 200., 100., 50., json!({})),
        "frame",
    );
    code.text = "let x = 1;".into();
    let raw = vec![frame, text, sticky, plain, note, code];
    let specs = text_specs(&raw, &[])
        .unwrap()
        .into_iter()
        .map(|spec| (spec.id.clone(), spec))
        .collect::<std::collections::HashMap<_, _>>();
    let text = &specs["text"];
    assert_eq!((text.x, text.y, text.size, text.weight), (0., 0., 20., 700));
    assert_eq!(text.line_height, Some(1.4));
    assert_eq!(text.family, "Team Font");
    assert_eq!(text.foreground, "#ff0000");
    assert_eq!(text.clip, [0., 0., 70., 40.]);
    let sticky = &specs["sticky"];
    assert_eq!(
        (sticky.x, sticky.y, sticky.width, sticky.height),
        (14., 14., 72., 72.)
    );
    let plain = &specs["plain"];
    assert!(!plain.design);
    assert_eq!((plain.x, plain.y, plain.size), (15., 45., 14.));
    assert_eq!(plain.clip, [1., 31., 99., 99.]);
    let plain_svg = export_svg(std::slice::from_ref(&raw[3]), "plain").unwrap();
    assert!(
        !plain_svg.content.contains("fill=\"#ffffff\""),
        "일반text의object.color는선택전투명배경을바꾸지않습니다"
    );
    let note = &specs["note"];
    assert_eq!((note.x, note.y, note.size), (18., 44., 16.));
    assert_eq!(note.line_height, Some(1.7));
    let scene = native_render_layers(&raw).unwrap();
    assert!(!scene
        .widgets
        .iter()
        .any(|widget| widget.object.id == "code"));
    assert!(scene
        .layers
        .iter()
        .any(|layer| layer.svg.contains("-text-clip")));
    assert!(!export_svg(&raw, "text")
        .unwrap()
        .content
        .split("</metadata>")
        .next()
        .unwrap()
        .contains("__nativeTextSpec"));
}
#[test]
fn authenticated_large_asset_bindings_never_enter_source_validation_or_metadata() {
    use base64::Engine;
    let image = object(
        "large-image",
        "image",
        10.,
        20.,
        80.,
        60.,
        json!({"url":"/api/assets/large"}),
    );
    let raw = vec![image];
    wa_core::validate_objects(&raw).unwrap();
    let mut pixels = image::RgbaImage::new(768, 512);
    let mut seed = 7u32;
    for pixel in pixels.pixels_mut() {
        for channel in &mut pixel.0 {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            *channel = (seed >> 24) as u8;
        }
    }
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(pixels)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    let uri = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes.into_inner())
    );
    assert!(uri.len() > 1_000_000);
    let bindings = std::collections::BTreeMap::from([("/api/assets/large".into(), uri.clone())]);
    let mut rebound = raw.clone();
    rebind_assets(&mut rebound, &bindings);
    assert!(wa_core::validate_objects(&rebound).is_err());
    let exported =
        export_svg_with_assets(&raw, &[], &[], &bindings, "대형첨부", &Default::default()).unwrap();
    let xml = roxmltree::Document::parse(&exported.content).unwrap();
    let metadata = xml
        .descendants()
        .find(|node| node.has_tag_name("metadata"))
        .unwrap()
        .text()
        .unwrap();
    let source: Vec<Object> = serde_json::from_str(metadata).unwrap();
    assert_eq!(source[0].data["url"], "/api/assets/large");
    assert!(exported.content.contains(&uri));
    let plan =
        native_render_layers_with_assets(&raw, &[], &[], &bindings, &Default::default()).unwrap();
    assert!(plan.layers[0].svg.contains(&uri));
    assert!(
        native_render_layer_with_assets(&raw, &[], "large-image", &[], &bindings)
            .unwrap()
            .svg
            .contains(&uri)
    );
    assert!(
        native_local_content_layer_with_assets(&raw, &[], "large-image", &[], &bindings)
            .unwrap()
            .svg
            .contains(&uri)
    );
    assert_eq!(raw[0].data["url"], "/api/assets/large");
}
#[test]
fn svg_segment_editor_preserves_multiple_contours_and_normalizes_arcs_without_running_source() {
    let original = "M1 2 h5 v7 z M20 20 q10 -5 20 0 t20 0 a4 3 0 0 1 10 10 z";
    let mut segments = parse_path_segments(original).unwrap();
    assert_eq!(
        segments
            .iter()
            .filter(|segment| matches!(segment, SvgSegment::MoveTo { .. }))
            .count(),
        2
    );
    assert_eq!(
        segments
            .iter()
            .filter(|segment| matches!(segment, SvgSegment::ClosePath))
            .count(),
        2
    );
    assert!(segments
        .iter()
        .any(|segment| matches!(segment, SvgSegment::CurveTo { .. })));
    assert_eq!(
        parse_path_segments(&path_segments_svg(&segments).unwrap()).unwrap(),
        segments
    );
    segments[1] = SvgSegment::LineTo { x: 77., y: 88. };
    let edited = path_segments_svg(&segments).unwrap();
    assert!(edited.contains("L 77 88"));
    assert!(edited.contains("M 20 20"));
    assert!(path_segments_svg(&[SvgSegment::LineTo { x: 0., y: 0. }]).is_err());
    assert!(path_segments_svg(&[SvgSegment::MoveTo { x: f64::NAN, y: 0. }]).is_err());
    assert!(parse_path_segments("M 0").is_err());
}

#[test]
fn horizontal_layout_matches_existing_fixed_fill_and_cross_alignment_contract() {
    let source = vec![
        object(
            "frame",
            "frame",
            20.,
            20.,
            240.,
            80.,
            json!({"design":{"layout":{"direction":"horizontal","padding":12,"gap":8,"align":"center"}}}),
        ),
        child(object("a", "text", 32., 32., 120., 40., json!({})), "frame"),
        child(
            object(
                "b",
                "text",
                60.,
                32.,
                40.,
                10.,
                json!({"design":{"layout":{"widthMode":"fill","heightMode":"fill"}}}),
            ),
            "frame",
        ),
    ];
    let flat = layout_flattened(&source).unwrap();
    let a = flat.iter().find(|o| o.id == "a").unwrap();
    let b = flat.iter().find(|o| o.id == "b").unwrap();
    assert_eq!((a.x, a.y), (32., 40.));
    assert_eq!((b.x, b.y, b.width, b.height), (160., 32., 88., 56.));
    assert_eq!(source[2].width, 40.); // Derived layout leaves shared fallback dimensions intact.
}
#[test]
fn hug_fill_dependency_keeps_stored_fallback_and_absolute_children_are_not_distributed() {
    let source = vec![
        object(
            "f",
            "frame",
            0.,
            0.,
            300.,
            120.,
            json!({"design":{"layout":{"direction":"horizontal","padding":10,"widthMode":"hug","heightMode":"hug"}}}),
        ),
        child(
            object(
                "a",
                "text",
                30.,
                40.,
                20.,
                20.,
                json!({"design":{"layout":{"widthMode":"fill","heightMode":"fill"}}}),
            ),
            "f",
        ),
        child(
            object(
                "absolute",
                "text",
                80.,
                90.,
                20.,
                20.,
                json!({"design":{"layout":{"absolute":true}}}),
            ),
            "f",
        ),
    ];
    let flat = layout_flattened(&source).unwrap();
    assert_eq!((flat[0].width, flat[0].height), (300., 120.));
    let absolute = flat.iter().find(|o| o.id == "absolute").unwrap();
    assert_eq!((absolute.x, absolute.y), (80., 90.));
}
#[test]
fn source_components_expand_with_override_while_variable_bindings_are_derived() {
    let mut source = vec![
        object(
            "button",
            "component",
            20.,
            20.,
            240.,
            80.,
            json!({"design":{"layout":{"direction":"horizontal","padding":12}}}),
        ),
        child(
            object(
                "label",
                "text",
                32.,
                32.,
                120.,
                40.,
                json!({"design":{"typography":{"size":18},"bindings":{"design.typography.size":"size"}}}),
            ),
            "button",
        ),
        object(
            "instance",
            "instance",
            400.,
            40.,
            240.,
            80.,
            json!({"instance":{"sourceId":"button","overrides":{"label":{"text":"인스턴스","design.typography.weight":700}}}}),
        ),
        object(
            "size",
            "variable",
            0.,
            0.,
            1.,
            1.,
            json!({"variable":{"name":"크기","type":"number","value":22}}),
        ),
    ];
    source[1].text = "원본".into();
    let flat = layout_flattened(&source).unwrap();
    let original = flat.iter().find(|o| o.id == "label").unwrap();
    let instance = flat.iter().find(|o| o.id == "instance/label").unwrap();
    assert_eq!(original.text, "원본");
    assert_eq!(instance.text, "인스턴스");
    assert_eq!(instance.data["design"]["typography"]["size"], 22);
    assert_eq!(instance.data["design"]["typography"]["weight"], 700);
    assert_eq!((instance.x, instance.y), (412., 52.));
}
#[test]
fn component_and_parent_cycles_fail_without_mutating_inputs() {
    let source = vec![
        object(
            "a",
            "instance",
            0.,
            0.,
            100.,
            100.,
            json!({"instance":{"sourceId":"b"}}),
        ),
        object(
            "b",
            "instance",
            0.,
            0.,
            100.,
            100.,
            json!({"instance":{"sourceId":"a"}}),
        ),
    ];
    assert!(compute_layout(&source).is_err());
    assert_eq!(source[0].data["instance"]["sourceId"], "b");
}
#[test]
fn path_handles_and_freehand_points_preserve_editability() {
    let data = json!({"design":{"path":{"closed":true,"points":{"b":{"id":"b","order":1,"x":20,"y":10,"inX":-2,"inY":3},"a":{"id":"a","order":0,"x":1,"y":2,"outX":4,"outY":5}}}}});
    let path = path_to_svg(&data).unwrap();
    assert!(path.starts_with("M 1 2 C 5 7 18 13 20 10"));
    assert!(path.ends_with(" Z"));
    let ink = ink_object(
        &[Point { x: 10., y: 20. }, Point { x: 15., y: 25. }],
        "#00aa11",
        4.,
        1.,
    )
    .unwrap();
    assert_eq!(ink.data["freehand"]["sampleCount"], 2);
    assert!(path_to_svg(&ink.data).unwrap().contains("L"));
    assert!(path_to_svg(&json!({"pathD":"M invalid"})).is_err());
}
#[test]
fn svg_import_flattens_group_transform_and_preserves_unsupported_source() {
    let imported=import_svg("<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100'><g transform='translate(10 20)' fill='#aabbcc'><path d='M0 0 L10 0' transform='scale(2)'/></g><foreignObject width='10' height='10'><p>보존</p></foreignObject></svg>").unwrap();
    let path = imported.objects.iter().find(|o| o.kind == "path").unwrap();
    assert_eq!(path_to_svg(&path.data).unwrap(), "M 10 20 L 30 20 ");
    assert_eq!(path.color, "#aabbcc");
    assert!(imported.objects[0].data["importSource"]["source"]
        .as_str()
        .unwrap()
        .contains("foreignObject"));
    assert!(!imported.warnings.is_empty());
}
#[test]
fn svg_html_export_escapes_user_content_and_roundtrips_original_metadata() {
    let mut object = object("x", "text", 0., 0., 100., 100., json!({}));
    object.text = "한글🙂<script>alert(1)</script>".into();
    let svg = export_svg(&[object.clone()], "<이름>").unwrap();
    roxmltree::Document::parse(&svg.content).unwrap();
    assert!(svg.content.contains("&lt;script&gt;"));
    assert!(!svg.content.contains("<script>"));
    let html = export_html(&[object], "테스트").unwrap();
    assert!(html.content.contains("application/json"));
    assert!(html.content.contains("\\u003cscript\\u003e"));
}
#[test]
fn bundle_roundtrip_checks_integrity_and_defers_asset_rebinding() {
    let source = vec![object(
        "image",
        "image",
        0.,
        0.,
        100.,
        100.,
        json!({"url":"/api/assets/source"}),
    )];
    let asset = Asset {
        reference: "/api/assets/source".into(),
        mime: "image/png".into(),
        bytes: vec![1, 2, 3, 4],
    };
    let bytes = export_bundle(&source, "문서", &[asset], None).unwrap();
    let mut imported = import_bundle(&bytes).unwrap();
    assert_eq!(imported.title, "문서");
    assert_eq!(imported.assets[0].bytes, vec![1, 2, 3, 4]);
    assert!(imported.objects[0].data["url"]
        .as_str()
        .unwrap()
        .starts_with("bundle:assets/"));
    let mapping = std::collections::BTreeMap::from([(
        imported.assets[0].reference.clone(),
        "/api/assets/new".into(),
    )]);
    rebind_assets(&mut imported.objects, &mapping);
    assert_eq!(imported.objects[0].data["url"], "/api/assets/new");
    assert!(export_bundle(&source, "문서", &[], None).is_err());
    let mut archive = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    archive
        .start_file("../escape", zip::write::SimpleFileOptions::default())
        .unwrap();
    use std::io::Write;
    archive.write_all(b"bad").unwrap();
    let bad = archive.finish().unwrap().into_inner();
    assert!(import_bundle(&bad).is_err());
}
#[test]
fn copied_live_references_move_but_history_and_plugin_payload_remain_literal() {
    let objects = vec![
        object(
            "a",
            "sticky",
            0.,
            0.,
            100.,
            100.,
            json!({"review":{"namespace":"workanything.review.v1","relatedIds":{"b":true},"comments":{"c":{"authorId":"old","text":"의견","anchor":{"objectId":"b"}}},"votes":{}},"fromId":"b"}),
        ),
        object("b", "sticky", 20., 20., 100., 100., json!({})),
        object(
            "plugin",
            "plugin:opaque",
            0.,
            0.,
            100.,
            100.,
            json!({"objectId":"a","privateNamespace":{"fromId":"b"}}),
        ),
    ];
    let copied = remap_objects(&objects, 40.).unwrap();
    assert_eq!(copied[0].data["fromId"], copied[1].id);
    assert_eq!(copied[0].data["review"]["relatedIds"][&copied[1].id], true);
    assert_eq!(copied[0].data["review"]["comments"], json!({}));
    assert_eq!(
        copied[0].data["review"]["imported"]["comments"]["c"]["anchor"]["objectId"],
        "b"
    );
    assert_eq!(copied[2].data["objectId"], "a");
    assert_eq!(copied[0].x, 40.);
}
#[test]
fn affine_inverse_restores_coordinates_after_nested_transforms() {
    let matrix = Affine::scale(2., 3.)
        .then(Affine::rotate(45.))
        .then(Affine::translate(10., 20.));
    let point = Point { x: 4., y: 9. };
    let restored = matrix.inverse().unwrap().point(matrix.point(point));
    assert!((restored.x - point.x).abs() < 1e-10 && (restored.y - point.y).abs() < 1e-10);
}

#[test]
fn bundle_rejects_stale_crdt_and_repacked_content_with_invalid_manifest() {
    let source = vec![object("note", "code", 0., 0., 100., 100., json!({}))];
    let document = import_document_json(&export_document_json(&source, "원문").unwrap()).unwrap();
    let mut changed = source.clone();
    changed[0].text = "다른 저장 시점".into();
    assert!(export_bundle(&changed, "문서", &[], Some(&document.state)).is_err());
    let bytes = export_bundle(&source, "문서", &[], Some(&document.state)).unwrap();
    let mut input = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut output = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    use std::io::{Read, Write};
    for i in 0..input.len() {
        let mut entry = input.by_index(i).unwrap();
        let name = entry.name().to_owned();
        let mut content = Vec::new();
        entry.read_to_end(&mut content).unwrap();
        if name == "document.json" {
            content.push(b' ');
        }
        output
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        output.write_all(&content).unwrap();
    }
    assert!(import_bundle(&output.finish().unwrap().into_inner()).is_err());
}

#[test]
fn angular_raster_matches_existing_web_shader_coordinate_contract() {
    let paint = json!({"type":"angular","cx":50,"cy":50,"rx":50,"ry":50,"angle":0,"stops":{"a":{"id":"a","offset":0,"color":"#ff0000"},"b":{"id":"b","offset":1,"color":"#0000ff"}}});
    let rgba = rasterize_paint(&paint, 11, 11).unwrap();
    let pixel = |x: usize, y: usize| &rgba[(y * 11 + x) * 4..(y * 11 + x + 1) * 4];
    assert_eq!(pixel(5, 0), [255, 0, 0, 255]);
    assert_eq!(pixel(10, 5), [191, 0, 64, 255]);
    assert_eq!(pixel(5, 10), [128, 0, 128, 255]);
    assert_eq!(pixel(0, 5), [64, 0, 191, 255]);
    assert!(rasterize_paint(&paint, 4000, 4000).is_err());
}
fn mesh() -> serde_json::Value {
    json!({"rows":2,"columns":2,"points":{"a":{"id":"a","row":0,"column":0,"x":0,"y":0,"color":"#ff0000"},"b":{"id":"b","row":0,"column":1,"x":100,"y":0,"color":"#00ff00"},"c":{"id":"c","row":1,"column":1,"x":100,"y":100,"color":"#0000ff"},"d":{"id":"d","row":1,"column":0,"x":0,"y":100,"color":"#ffffff"}}})
}
#[test]
fn mesh_raster_matches_bilinear_patch_and_rejects_folded_cells() {
    let paint = json!({"type":"mesh","mesh":mesh()});
    let rgba = rasterize_paint(&paint, 9, 9).unwrap();
    assert_eq!(
        &rgba[(4 * 9 + 4) * 4..(4 * 9 + 5) * 4],
        &[128, 128, 128, 255]
    );
    let png = rasterize_paint_png(&paint, 9, 9).unwrap();
    let decoded = image::load_from_memory(&png).unwrap();
    assert_eq!((decoded.width(), decoded.height()), (9, 9));
    let mut invalid = mesh();
    invalid["points"]["b"]["x"] = json!(-10);
    assert!(mesh_triangles(&invalid, 12).is_err());
}
#[test]
fn exported_design_contains_raster_paints_shadows_fonts_crop_and_visual_bounds() {
    let mut text = object(
        "label",
        "text",
        0.,
        0.,
        100.,
        100.,
        json!({"design":{"fills":{"a":{"id":"a","order":0,"type":"angular","stops":{"a":{"offset":0,"color":"red"},"b":{"offset":1,"color":"blue"}}}},"typography":{"family":"Noto Sans KR","weight":700,"align":"center","size":20},"shadows":{"s":{"id":"s","x":10,"y":8,"blur":4,"spread":2,"color":"#00000080"}},"blur":1}}),
    );
    text.text = "한글🙂".into();
    let image = object(
        "image",
        "image",
        120.,
        0.,
        100.,
        100.,
        json!({"url":"/api/assets/image","imageView":{"namespace":"workanything.image-view.v1","sourceUrl":"/api/assets/image","sourceWidth":1000,"sourceHeight":800,"crop":{"x":0.2,"y":0.1,"width":0.4,"height":0.5}}}),
    );
    let svg = export_svg(&[text, image], "디자인").unwrap();
    roxmltree::Document::parse(&svg.content).unwrap();
    assert!(svg.content.contains("data:image/png;base64,"));
    assert!(svg.content.contains("feGaussianBlur"));
    assert!(svg.content.contains("font-weight=\"700\""));
    assert!(svg.content.contains("text-anchor=\"middle\""));
    assert!(svg.content.contains("viewBox=\"200 80 400 400\""));
    assert_eq!(svg.warnings.len(), 1);
    assert!(
        svg.warnings[0].contains("layout_text"),
        "순수SVG1차출력은폰트줄배치를완료로표시하지않습니다"
    );
}

#[test]
fn bundle_treats_yjs_numeric_representation_as_the_same_user_value() {
    let objects = vec![object(
        "numbers",
        "shape",
        0.,
        0.,
        100.,
        100.,
        json!({"design":{"opacity":1,"typography":{"size":16}},"userData":{"nested":[1,2.5,-4]}}),
    )];
    let document = import_document_json(&export_document_json(&objects, "문서").unwrap()).unwrap();
    let bundle = export_bundle(&objects, "문서", &[], Some(&document.state)).unwrap();
    let imported = import_bundle(&bundle).unwrap();
    assert_eq!(imported.objects[0].data["userData"]["nested"][0], 1);
}

#[test]
fn semantic_css_and_tailwind_export_preserve_images_tables_comments_and_escape_scripts() {
    let mut markdown = object(
        "markdown",
        "markdown",
        12.,
        24.,
        240.,
        160.,
        json!({"design":{"typography":{"family":"Noto Sans KR","size":18,"weight":700}},"review":{"namespace":"workanything.review.v1","comments":{"c":{"id":"c","authorName":"검토자","text":"의견🙂"}},"votes":{}}}),
    );
    markdown.text = "# 안내\n\n**굵은 글자**\n<script>window.bad=1</script>".into();
    let image = object(
        "image",
        "image",
        260.,
        24.,
        100.,
        100.,
        json!({"url":"/api/assets/image"}),
    );
    let table = object(
        "table",
        "table",
        12.,
        200.,
        300.,
        100.,
        json!({"table":{"columns":{"c":{"id":"c","label":"이름","order":0}},"rows":{"r":{"id":"r","order":0,"cells":{"c":"한글값"}}}}}),
    );
    let source = vec![markdown, image, table];
    let asset = Asset {
        reference: "/api/assets/image".into(),
        mime: "image/png".into(),
        bytes: vec![1, 2, 3],
    };
    let inline = export_css_html(&source, "제목", false, std::slice::from_ref(&asset)).unwrap();
    assert!(inline.content.contains("<strong>굵은 글자</strong>"));
    assert!(inline.content.contains("&lt;script&gt;"));
    assert!(!inline.content.contains("<script>window.bad"));
    assert!(inline.content.contains("data:image/png;base64,AQID"));
    assert!(inline.content.contains("<th>이름</th>"));
    assert!(inline.content.contains("<td>한글값</td>"));
    assert!(inline.content.contains("검토자"));
    assert!(inline.content.contains("의견🙂"));
    assert!(inline.content.contains("connect-src 'none'"));
    assert!(inline.warnings.is_empty());
    let tailwind = export_tailwind(&source, "제목", &[asset]).unwrap();
    assert!(tailwind.content.contains("[left:12px]"));
    assert!(tailwind.content.contains("class=\"["));
    assert!(tailwind.content.contains("left:12px"));
}
#[test]
fn css_export_renders_mermaid_without_running_live_device_objects() {
    let mut diagram = object("mermaid", "mermaid", 0., 0., 300., 200., json!({}));
    diagram.text = "graph TD\nA[시작] --> B[완료]".into();
    let db = object(
        "db",
        "database",
        320.,
        0.,
        300.,
        200.,
        json!({"snapshot":{"columns":["name"],"rows":[["공유한 값"]]}}),
    );
    let result = export_css_html(&[diagram, db], "문서", false, &[]).unwrap();
    assert!(result.content.contains("<svg"));
    assert!(result.content.contains("시작"));
    assert!(result.content.contains("공유한 값"));
    assert!(result
        .warnings
        .iter()
        .any(|warning| warning.contains("실행 세션에는 접근하지 않습니다")));
}

#[test]
fn inherited_theme_uses_existing_selected_axes_and_stable_document_order() {
    let source = vec![
        object(
            "a-theme",
            "theme",
            0.,
            0.,
            1.,
            1.,
            json!({"theme":{"axes":{"mode":["light","dark"]},"selected":{"mode":"light"}}}),
        ),
        object(
            "z-theme",
            "theme",
            0.,
            0.,
            1.,
            1.,
            json!({"theme":{"selected":{"mode":"dark"}}}),
        ),
        object(
            "frame",
            "frame",
            0.,
            0.,
            100.,
            100.,
            json!({"design":{"theme":{"mode":"light"}}}),
        ),
        child(
            object(
                "label",
                "text",
                0.,
                0.,
                50.,
                20.,
                json!({"design":{"bindings":{"design.typography.size":"size"}}}),
            ),
            "frame",
        ),
        object(
            "size",
            "variable",
            0.,
            0.,
            1.,
            1.,
            json!({"variable":{"type":"number","name":"크기","value":10,"values":{"dark":{"id":"dark","order":0,"when":{"mode":"dark"},"value":20}}}}),
        ),
    ];
    let nodes = layout_flattened(&source).unwrap();
    assert_eq!(
        nodes.iter().find(|o| o.id == "label").unwrap().data["design"]["typography"]["size"],
        10
    );
    let mut source = source;
    source[2].data["design"]["theme"] = json!({});
    let nodes = layout_flattened(&source).unwrap();
    assert_eq!(
        nodes.iter().find(|o| o.id == "label").unwrap().data["design"]["typography"]["size"],
        20
    );
}
#[test]
fn instance_slots_replace_defaults_in_the_correct_local_coordinate_space() {
    let source = vec![
        object("button", "component", 20., 20., 240., 80., json!({})),
        child(
            object(
                "slot",
                "slot",
                32.,
                32.,
                180.,
                40.,
                json!({"design":{"slot":{"name":"content"}}}),
            ),
            "button",
        ),
        child(
            object("default", "text", 40., 40., 50., 20., json!({})),
            "slot",
        ),
        object(
            "instance",
            "instance",
            400.,
            40.,
            240.,
            80.,
            json!({"instance":{"sourceId":"button","overrides":{}}}),
        ),
        child(
            object(
                "replacement",
                "text",
                408.,
                48.,
                50.,
                20.,
                json!({"slotPath":"slot"}),
            ),
            "instance",
        ),
    ];
    let nodes = layout_flattened(&source).unwrap();
    assert!(nodes.iter().any(|o| o.id == "default"));
    assert!(!nodes.iter().any(|o| o.id == "instance/slot/default"));
    let replaced = nodes
        .iter()
        .find(|o| o.id == "instance/slot/replacement")
        .unwrap();
    assert_eq!((replaced.x, replaced.y), (420., 60.));
}

fn script(source: &str) -> Object {
    let mut root = object(
        "script",
        "script",
        20.,
        30.,
        300.,
        200.,
        json!({"script":{"namespace":"workanything.script.v1","inputs":{"count":{"id":"count","label":"개수","type":"number","default":2,"min":1,"max":10},"label":{"id":"label","label":"문구","type":"string","default":"한글🙂"}},"values":{"count":2}}}),
    );
    root.text = source.into();
    root
}
#[test]
fn script_vm_matches_existing_function_inputs_geometry_and_determinism() {
    let root=script("(input,canvas)=>Array.from({length:input.count},(_,i)=>({id:'n'+i,kind:'text',x:i*10,y:0,width:100,height:30,text:input.label+canvas.width,color:'#ffffff'}))");
    let a = run_script_vm(&root).unwrap();
    let b = run_script_vm(&root).unwrap();
    assert_eq!(a.len(), 2);
    assert_eq!((a[1].x, a[1].y), (30., 30.));
    assert_eq!(a[0].text, "한글🙂300");
    assert_eq!(
        serde_json::to_value(a).unwrap(),
        serde_json::to_value(b).unwrap()
    );
}
#[test]
fn script_vm_has_no_host_or_nondeterministic_capabilities() {
    let root=script("()=>{for(const name of ['Date','fetch','process','require','document','navigator','Worker','FileReader','Atomics','SharedArrayBuffer'])if(typeof globalThis[name]!=='undefined')throw Error(name);let rejected=false;try{Math.random()}catch(e){rejected=true}if(!rejected)throw Error('random');return []}");
    assert!(run_script_vm(&root).unwrap().is_empty());
}
#[test]
fn script_rejects_device_objects_hidden_references_invalid_inputs_and_async() {
    for kind in ["terminal", "database", "browser", "plugin:evil", "script"] {
        let root = script(&format!("()=>[{{kind:'{kind}'}}]"));
        assert!(run_script_vm(&root).is_err());
    }
    assert!(run_script_vm(&script(
        "()=>[{data:{design:{importStyle:{background:'red'}}}}]"
    ))
    .is_err());
    assert!(run_script_vm(&script("async()=>[]")).is_err());
    assert!(run_script_vm(&script("()=>Array.from({length:251},(_,i)=>({id:'n'+i}))")).is_err());
    let mut root = script("()=>[]");
    root.data["script"]["values"]["count"] = json!(20);
    assert!(run_script_vm(&root).is_err());
}
#[test]
fn script_vm_limits_loop_memory_stack_and_serialized_output() {
    let started = std::time::Instant::now();
    assert!(run_script_vm(&script("()=>{while(true){}return []}")).is_err());
    assert!(started.elapsed() < std::time::Duration::from_secs(2));
    assert!(run_script_vm(&script(
        "()=>{const a=new Array(100000000).fill(0);return []}"
    ))
    .is_err());
    assert!(run_script_vm(&script("()=>{function f(){return f()}f();return []}")).is_err());
    assert!(run_script_vm(&script("()=>[{text:'x'.repeat(600000)}]")).is_err());
}
#[test]
fn css_color4_uses_actual_shadcn_oklch_and_alpha() {
    let white = color_rgba("oklch(1 0 0)", 1.).unwrap();
    assert!(white[0] > 0.99 && white[1] > 0.99 && white[2] > 0.99);
    let dark = color_rgba("oklch(0.145 0 0)", 0.5).unwrap();
    assert!(dark[0] < 0.1 && dark[1] < 0.1 && dark[2] < 0.1);
    assert_eq!(dark[3], 0.5);
}

#[test]
fn native_materialized_shader_paints_preserve_geometry_opacity_but_stay_out_of_metadata() {
    let shape = object(
        "shape",
        "shape",
        0.,
        0.,
        120.,
        90.,
        json!({"shape":"triangle","design":{"fills":{"gpu":{"id":"gpu","order":0,"type":"shader","shaderId":"source","opacity":0.4}}}}),
    );
    assert!(export_svg(&[shape.clone()], "원문")
        .unwrap()
        .warnings
        .iter()
        .any(|warning| warning.contains("shader")));
    let png = rasterize_paint_png(&json!({"type":"solid","color":"#ff0000"}), 2, 2).unwrap();
    let mut visual = shape.clone();
    visual.data = json!({});
    visual.data["__materializedPaints"] =
        json!({"gpu":format!("data:image/png;base64,{}",STANDARD.encode(png))});
    let exported = export_svg_with_visuals(
        &[shape.clone()],
        &[visual.clone()],
        "파생",
        &Default::default(),
    )
    .unwrap();
    assert!(exported.content.contains("<pattern"));
    assert!(exported.content.contains("opacity=\"0.4\""));
    assert!(exported.content.contains("<path"));
    assert!(!exported.content.contains("__materializedPaints"));
    assert!(exported.content.contains("shaderId"));
    assert!(!exported
        .warnings
        .iter()
        .any(|warning| warning.contains("shader paint")));
    assert!(!export_css_html_with_previews(
        &[shape.clone()],
        &[],
        &[visual.clone()],
        "파생",
        false,
        &[],
        &Default::default()
    )
    .unwrap()
    .content
    .contains("__materializedPaints"));
    visual.data["__materializedPaints"]["gpu"] = json!("https://outside.invalid/pixel.png");
    assert!(export_svg_with_visuals(&[shape], &[visual], "불허", &Default::default()).is_err());
}

#[test]
fn opaque_source_fields_with_visual_names_are_preserved_but_never_interpreted_as_pixels_or_native_flags(
) {
    let source = object(
        "extension",
        "plugin:example/test",
        0.,
        0.,
        100.,
        80.,
        json!({"pluginVersion":"1.0.0","__materializedPaints":{"literal":"not a PNG"},"__materializedEffect":{"owned":"plugin"},"__materializedWidget":"literal", "__nativeTextSpec":{"literal":true},"__nativeTextLayout":"foreign", "__nativeOverlay":true,"__nativeAncestorOnly":true,"__nativeShader":true,"__nativeTextBounds":[-999,-999,999,999]}),
    );
    wa_core::validate_objects(std::slice::from_ref(&source)).unwrap();
    let svg = export_svg(std::slice::from_ref(&source), "opaque").unwrap();
    let xml = roxmltree::Document::parse(&svg.content).unwrap();
    let metadata = xml
        .descendants()
        .find(|node| node.has_tag_name("metadata"))
        .unwrap()
        .text()
        .unwrap();
    let restored: Vec<Object> = serde_json::from_str(metadata).unwrap();
    assert_eq!(restored[0].data, source.data);
    assert!(!svg
        .content
        .split("</metadata>")
        .nth(1)
        .unwrap()
        .contains("<image"));
    let html = export_html(std::slice::from_ref(&source), "opaque").unwrap();
    assert!(html.content.contains("not a PNG"));
    let plan = native_render_layers(std::slice::from_ref(&source)).unwrap();
    assert_eq!(plan.widgets.len(), 1);
    assert_eq!(plan.widgets[0].object.kind, "plugin:example/test");
    assert!(!plan.widgets[0].object.data["__nativeOverlay"].is_boolean());
    assert!(!plan.widgets[0].object.data["__materializedWidget"].is_string());
    assert!(plan.text_specs.is_empty());
    let mut oversized = source;
    oversized.data["__nativeTextLayout"] = json!("x".repeat(1_000_001));
    assert!(export_svg(&[oversized], "raw limit").is_err());
}

#[test]
fn image_export_ignores_crop_from_a_replaced_source_and_preserves_its_raw_metadata() {
    let mut image = object(
        "image",
        "image",
        0.,
        0.,
        120.,
        90.,
        json!({"url":"/api/assets/new","imageView":{"namespace":"workanything.image-view.v1","sourceUrl":"/api/assets/old","sourceWidth":1000,"sourceHeight":800,"crop":{"x":0.1,"y":0.2,"width":0.3,"height":0.4}}}),
    );
    let output = export_svg(&[image.clone()], "교체").unwrap().content;
    assert!(output.contains("href=\"/api/assets/new\""));
    assert!(output.contains("preserveAspectRatio=\"xMidYMid meet\""));
    assert!(!output.contains("viewBox=\"100 160 300 320\""));
    assert!(output.contains("/api/assets/old"));
    image.data["imageView"]["sourceUrl"] = json!("/api/assets/new");
    assert!(export_svg(&[image], "같은원본")
        .unwrap()
        .content
        .contains("viewBox=\"100 160 300 320\""));
}

#[test]
fn fill_blending_opacity_disabled_layers_and_multifill_text_are_exported_independently() {
    let design = json!({"foreground":"#123456","fills":{"base":{"id":"base","order":0,"type":"solid","color":"#ff0000","opacity":0.5},"blend":{"id":"blend","order":1,"type":"solid","color":"#00ff00","opacity":0.7,"blend":"multiply"},"hidden":{"id":"hidden","order":2,"type":"solid","color":"#0000ff","enabled":false}}});
    let shape = object(
        "shape",
        "shape",
        0.,
        0.,
        100.,
        100.,
        json!({"shape":"triangle","design":design}),
    );
    let output = export_svg(&[shape], "혼합").unwrap();
    let document = roxmltree::Document::parse(&output.content).unwrap();
    let paints: Vec<_> = document
        .descendants()
        .filter(|node| node.has_tag_name("path") && node.attribute("fill") != Some("none"))
        .collect();
    assert_eq!(paints.len(), 2);
    assert_eq!(
        paints[1].attribute("style"),
        Some("mix-blend-mode:multiply")
    );
    assert_eq!(paints[0].attribute("opacity"), Some("0.5"));
    let mut text = object("text", "text", 0., 0., 100., 100., json!({"design":design}));
    text.text = "여러채우기🙂".into();
    let output = export_svg(&[text.clone()], "문자").unwrap();
    let document = roxmltree::Document::parse(&output.content).unwrap();
    assert_eq!(
        document
            .descendants()
            .filter(|node| node.has_tag_name("text"))
            .count(),
        2
    );
    let html = export_css_html(&[text], "문자", false, &[])
        .unwrap()
        .content;
    assert!(html.contains("background-clip:text"));
    assert!(html.contains("color:transparent"));
    let mut sticky = object(
        "sticky",
        "sticky",
        0.,
        0.,
        100.,
        100.,
        json!({"design":design}),
    );
    sticky.text = "전경 유지".into();
    let output = export_svg(&[sticky], "글자").unwrap();
    let document = roxmltree::Document::parse(&output.content).unwrap();
    assert_eq!(
        document
            .descendants()
            .find(|node| node.has_tag_name("text"))
            .unwrap()
            .attribute("fill"),
        Some("rgba(18,52,86,1)")
    );
}

#[test]
fn native_icon_export_uses_the_same_twelve_vector_identifiers_as_web() {
    for icon in icon_catalog() {
        let node = object(
            "icon",
            "icon",
            0.,
            0.,
            64.,
            64.,
            json!({"design":{"icon":icon.id,"foreground":"oklch(0.5 0.1 120)"}}),
        );
        let output = export_svg(&[node.clone()], &icon.name).unwrap();
        assert!(output.warnings.is_empty());
        assert!(output
            .content
            .contains("x=\"4\" y=\"4\" width=\"56\" height=\"56\""));
        assert!(output.content.contains("stroke-width=\"1.8\""));
        let parsed = roxmltree::Document::parse(&output.content).unwrap();
        assert!(parsed.descendants().any(
            |node| node.has_tag_name("g") && node.attribute("stroke-linecap") == Some("round")
        ));
        let html = export_css_html(&[node], &icon.name, false, &[]).unwrap();
        assert!(html.content.contains("viewBox=\"0 0 24 24\""));
    }
}
#[test]
fn empty_slot_is_visible_but_its_derived_label_never_changes_source_content() {
    let slot = object(
        "slot",
        "slot",
        10.,
        20.,
        100.,
        80.,
        json!({"design":{"slot":{"name":"내용"}}}),
    );
    let specs = text_specs(std::slice::from_ref(&slot), &[]).unwrap();
    assert_eq!(specs[0].text, "슬롯 · 내용");
    assert_eq!(specs[0].size, 11.);
    let output = export_svg(std::slice::from_ref(&slot), "slot").unwrap();
    assert!(output.content.contains("stroke-dasharray=\"3 3\""));
    assert!(output.content.contains("슬롯 · 내용"));
    assert!(slot.text.is_empty());
    let child = child(
        object("inside", "frame", 10., 20., 100., 80., json!({})),
        "slot",
    );
    let specs = text_specs(&[slot, child], &[]).unwrap();
    assert!(specs[0].text.is_empty());
}

#[test]
fn visible_binding_controls_the_whole_subtree_and_keeps_hidden_targets_inspectable() {
    let parent = object(
        "parent",
        "frame",
        0.,
        0.,
        100.,
        100.,
        json!({"design":{"bindings":{"visible":"show"}}}),
    );
    let mut child = object("child", "text", 8., 8., 30., 20., json!({}));
    child.parent_id = Some(parent.id.clone());
    child.text = "비밀표시🙂".into();
    let mut show = object(
        "show",
        "variable",
        0.,
        0.,
        1.,
        1.,
        json!({"variable":{"type":"boolean","value":false}}),
    );
    let objects = vec![parent.clone(), child.clone(), show.clone()];
    let roots = compute_layout(&objects).unwrap();
    assert_eq!(roots[0].children.len(), 1);
    assert!(flatten_layout(&roots).is_empty());
    let svg = export_svg(&objects, "숨김").unwrap();
    let parsed = roxmltree::Document::parse(&svg.content).unwrap();
    assert!(!parsed.descendants().any(|node| node.has_tag_name("text")));
    let html = export_css_html(&objects, "숨김", false, &[])
        .unwrap()
        .content;
    assert!(!html.contains("<div data-object-id=\"parent\""));
    show.data["variable"]["value"] = json!(true);
    let mut parent = parent;
    parent.data["hidden"] = json!(true);
    let objects = vec![parent, child, show];
    assert_eq!(layout_flattened(&objects).unwrap().len(), 2);
    let mut invalid = objects;
    invalid[0].data["design"]["bindings"] = json!({"unsupported%2Ewidth":"show"});
    assert!(compute_layout(&invalid).is_ok());
}

#[test]
fn instance_override_keys_preserve_unicode_dots_and_typed_variable_resolution() {
    let root = object("component", "component", 0., 0., 100., 100., json!({}));
    let mut child = object("child.A", "text", 0., 0., 20., 20., json!({}));
    child.parent_id = Some(root.id.clone());
    child.text = "원본".into();
    let key = instance_override_key("child.A", "text").unwrap();
    assert_eq!(key, "child%2EA|text");
    assert!(instance_override_key("child.A", "id").is_err());
    assert!(instance_override_key("child.A", "data.__proto__.x").is_err());
    let instance = object(
        "instance",
        "instance",
        200.,
        0.,
        100.,
        100.,
        json!({"instance":{"sourceId":"component","overrideFields":{key:"인스턴스🙂"}}}),
    );
    let variable = object(
        "v",
        "variable",
        0.,
        0.,
        1.,
        1.,
        json!({"variable":{"type":"number","value":1,"values":{"dark":{"id":"dark","order":0,"when":{"mode":"dark"},"value":2}}}}),
    );
    let objects = vec![root, child, instance, variable];
    let flat = layout_flattened(&objects).unwrap();
    assert_eq!(
        flat.iter()
            .find(|node| node.id == "instance/child.A")
            .unwrap()
            .text,
        "인스턴스🙂"
    );
    assert_eq!(objects[1].text, "원본");
    assert_eq!(
        resolve_variable(&objects, "v", &json!({"mode":"dark"}), "number").unwrap(),
        2
    );
    assert!(resolve_variable(&objects, "v", &json!({"mode":"dark"}), "color").is_err());
}

#[test]
fn portable_asset_inventory_and_rebinding_include_css_svg_markdown_font_and_snapshot_paths() {
    let snapshot = "/api/snapshots/share/versions/2/assets/image";
    let mut frame = object(
        "frame",
        "frame",
        0.,
        0.,
        100.,
        100.,
        json!({"importStyle":{"background-image":"url('/api/assets/a'),url(\"/api/assets/ab\")"},"importSource":{"format":"svg","source":"<svg><image href='/api/assets/svg'/></svg>"},"font":{"url":"/api/assets/font"},"snapshot":{"url":snapshot}}),
    );
    frame.text = "code mentions /api/assets/not-a-resource".into();
    let mut markdown = object("markdown", "markdown", 0., 0., 100., 100., json!({}));
    markdown.text = "![사진](/api/assets/markdown)".into();
    let plugin = object(
        "plugin",
        "plugin:opaque",
        0.,
        0.,
        100.,
        100.,
        json!({"code":"/api/assets/not-auto-rewritten","style":"url(/api/assets/opaque-source)"}),
    );
    let mut objects = vec![frame, markdown, plugin];
    let references = asset_references(&objects);
    for expected in [
        "/api/assets/a",
        "/api/assets/ab",
        "/api/assets/svg",
        "/api/assets/font",
        "/api/assets/markdown",
        snapshot,
        "/api/assets/not-auto-rewritten",
    ] {
        assert!(references.contains(expected));
    }
    assert!(!references.contains("/api/assets/not-a-resource"));
    assert!(!references.contains("/api/assets/opaque-source"));
    let mapping = std::collections::BTreeMap::from([
        ("/api/assets/a".into(), "bundle:assets/A".into()),
        ("/api/assets/ab".into(), "bundle:assets/AB".into()),
        ("/api/assets/svg".into(), "bundle:assets/SVG".into()),
        ("/api/assets/markdown".into(), "bundle:assets/MD".into()),
    ]);
    rebind_assets(&mut objects, &mapping);
    assert_eq!(
        objects[0].data["importStyle"]["background-image"],
        "url(\"bundle:assets/A\"),url(\"bundle:assets/AB\")"
    );
    assert!(objects[0].data["importSource"]["source"]
        .as_str()
        .unwrap()
        .contains("bundle:assets/SVG"));
    assert!(objects[1].text.contains("bundle:assets/MD"));
    assert_eq!(objects[2].data["style"], "url(/api/assets/opaque-source)");
}

#[test]
fn portable_assets_decode_css_escapes_xml_entities_and_image_set_before_rebinding() {
    let mut frame = object(
        "frame",
        "frame",
        0.,
        0.,
        100.,
        100.,
        json!({"importStyle":{"background-image":r#"image-set("/api/assets/a" 1x,url('/api/\61 ssets/ab') 2x),url(https://outside.test/api/assets/no)"#},"importSource":{"format":"svg","source":r#"<svg><image href="/api/assets/&#97;" style="fill:url(&quot;/api/assets/ab&quot;)"/></svg>"#}}),
    );
    let objects = std::slice::from_ref(&frame);
    let refs = asset_references(objects);
    assert_eq!(
        refs,
        std::collections::HashSet::from(["/api/assets/a".into(), "/api/assets/ab".into()])
    );
    let map = std::collections::BTreeMap::from([
        ("/api/assets/a".into(), "bundle:assets/A".into()),
        ("/api/assets/ab".into(), "bundle:assets/AB".into()),
    ]);
    rebind_assets(std::slice::from_mut(&mut frame), &map);
    let style = frame.data["importStyle"]["background-image"]
        .as_str()
        .unwrap();
    assert!(style.contains("image-set(url(\"bundle:assets/A\") 1x,url(\"bundle:assets/AB\") 2x)"));
    assert!(style.contains("url(https://outside.test/api/assets/no)"));
    let xml = frame.data["importSource"]["source"].as_str().unwrap();
    let document = roxmltree::Document::parse(xml).unwrap();
    let image = document
        .descendants()
        .find(|node| node.has_tag_name("image"))
        .unwrap();
    assert_eq!(image.attribute("href"), Some("bundle:assets/A"));
    assert_eq!(
        image.attribute("style"),
        Some("fill:url(\"bundle:assets/AB\")")
    );
}

#[test]
fn css_tokens_parse_real_css_theme_alias_units_and_roundtrip_without_execution() {
    let css="@import url('https://example.invalid/private.css'); :root { --size:16; --copy:var(--size); --color:oklch(1 0 0); --label:\"한글;🙂\"; --enabled:true; --gap:calc(1rem + 4px); } .dark { --size:20; --color:oklch(0.145 0 0); } .unrelated { --ignored:100; }";
    let preview = preview_css_tokens(css, &[]).unwrap();
    assert_eq!(preview.changes.len(), 6);
    assert!(preview.warnings.iter().any(|v| v.contains("다운로드")));
    assert!(preview.warnings.iter().any(|v| v.contains("String")));
    let selected = preview
        .changes
        .iter()
        .map(|change| change.id.clone())
        .collect();
    let operations = css_token_operations(&[], &preview, &selected).unwrap();
    let command = wa_core::Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: "tokens".into(),
        expected_revision: None,
        operations,
    };
    let (state, _, objects) = wa_core::command(&[], &command).unwrap();
    assert!(!state.is_empty());
    assert!(objects
        .iter()
        .any(|o| o.kind == "theme" && o.data["theme"]["axes"]["mode"] == json!(["light", "dark"])));
    let again = preview_css_tokens(css, &objects).unwrap();
    assert!(again.changes.iter().all(|change| !change.changed));
    let exported = export_css_tokens(&objects).unwrap();
    assert!(exported.contains("var(--size)"));
    assert!(exported.contains("calc(1rem + 4px)"));
    assert!(exported.contains("data-wa-theme-mode"));
    assert!(preview_css_tokens(&exported, &objects)
        .unwrap()
        .changes
        .iter()
        .all(|change| !change.changed));
}
#[test]
fn css_token_application_rejects_alias_cycles_unselected_dependency_and_stale_preview() {
    assert!(preview_css_tokens(":root{--a:var(--b);--b:var(--a)}", &[]).is_err());
    assert!(preview_css_tokens(":root{--a:var(--missing)}", &[]).is_err());
    assert!(preview_css_tokens(":root{--a:1}.dark{--a:'string'}", &[]).is_err());
    let preview = preview_css_tokens(":root{--a:1;--b:var(--a)}", &[]).unwrap();
    let alias = preview
        .changes
        .iter()
        .find(|change| change.name == "--b")
        .unwrap();
    assert!(css_token_operations(
        &[],
        &preview,
        &std::collections::HashSet::from([alias.id.clone()])
    )
    .is_err());
    let selected = preview.changes.iter().map(|c| c.id.clone()).collect();
    let command = wa_core::Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: "tokens".into(),
        expected_revision: None,
        operations: css_token_operations(&[], &preview, &selected).unwrap(),
    };
    let (_, _, mut objects) = wa_core::command(&[], &command).unwrap();
    let updated = preview_css_tokens(":root{--a:2;--b:var(--a)}", &objects).unwrap();
    objects
        .iter_mut()
        .find(|o| o.data["variable"]["name"] == "a")
        .unwrap()
        .data["variable"]["value"] = json!(3);
    assert!(css_token_operations(&objects, &updated, &selected).is_err());
}
#[test]
fn bundle_embedded_assets_with_identical_bytes_remain_consistent_with_original_crdt() {
    let source = vec![object(
        "frame",
        "frame",
        0.,
        0.,
        100.,
        100.,
        json!({"importStyle":{"background-image":"url('/api/assets/a'),url('/api/assets/b')"},"importSource":{"format":"svg","source":"<svg><image href='/api/assets/a'/></svg>"}}),
    )];
    let assets = vec![
        Asset {
            reference: "/api/assets/a".into(),
            mime: "image/png".into(),
            bytes: vec![1, 2, 3],
        },
        Asset {
            reference: "/api/assets/b".into(),
            mime: "image/png".into(),
            bytes: vec![1, 2, 3],
        },
    ];
    let bundle = export_bundle(&source, "문서", &assets, None).unwrap();
    let imported = import_bundle(&bundle).unwrap();
    assert!(imported.objects[0].data["importStyle"]["background-image"]
        .as_str()
        .unwrap()
        .contains("bundle:assets/"));
}

fn library_source(text: &str) -> serde_json::Value {
    let mut label = child(
        object(
            "label",
            "text",
            12.,
            12.,
            100.,
            30.,
            json!({"design":{"bindings":{"design.typography.size":"size"}}}),
        ),
        "button",
    );
    label.text = text.into();
    json!({"format":"workanything.library.v1","title":"버튼 라이브러리","revision":"v1","provenance":{"name":"Test","version":"v1","license":"MIT","url":"https://example.test/library"},"objects":[object("button","component",0.,0.,160.,60.,json!({"design":{"radius":8}})),label,object("size","variable",0.,0.,1.,1.,json!({"variable":{"name":"size","type":"number","value":16}}))]})
}
#[test]
fn library_installs_typed_definitions_and_instance_children_render_with_bindings() {
    let source = read_library_package(&library_source("원본").to_string()).unwrap();
    let preview = preview_library(&source, &[], "team", None).unwrap();
    let command = wa_core::Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: "library".into(),
        expected_revision: None,
        operations: library_operations(&[], &preview, false).unwrap(),
    };
    let (state, _, mut objects) = wa_core::command(&[], &command).unwrap();
    assert!(layout_flattened(&objects).unwrap().is_empty());
    let source = preview.record["mapping"]["button"].as_str().unwrap();
    objects.push(object(
        "instance",
        "instance",
        300.,
        10.,
        160.,
        60.,
        json!({"instance":{"sourceId":source,"overrides":{}}}),
    ));
    let rendered = layout_flattened(&objects).unwrap();
    let label = rendered.iter().find(|o| o.text == "원본").unwrap();
    assert_eq!(label.data["design"]["typography"]["size"], 16);
    assert_eq!(label.x, 312.);
    assert!(!state.is_empty());
}
#[test]
fn library_update_requires_explicit_local_overwrite_preserves_reviews_and_removed_definitions() {
    let source = library_source("원본");
    let preview = preview_library(&source, &[], "team", None).unwrap();
    let command = |operations| wa_core::Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: uuid::Uuid::new_v4().to_string(),
        expected_revision: None,
        operations,
    };
    let (state, _, mut objects) = wa_core::command(
        &[],
        &command(library_operations(&[], &preview, false).unwrap()),
    )
    .unwrap();
    let label_id = preview.record["mapping"]["label"].as_str().unwrap();
    objects.iter_mut().find(|o| o.id == label_id).unwrap().text = "사용자 수정".into();
    let mut updated = library_source("원격 변경");
    updated["revision"] = json!("v2");
    let update = preview_library(&updated, &objects, "team", Some(&preview.library_id)).unwrap();
    assert!(update.changes.iter().any(|c| c.local_modified));
    assert!(library_operations(&objects, &update, false).is_err());
    let operations = library_operations(&objects, &update, true).unwrap();
    let live = wa_core::command(
        &state,
        &command(vec![
            Operation::TextDelete {
                id: label_id.into(),
                index: 0,
                length: 2,
            },
            Operation::TextInsert {
                id: label_id.into(),
                index: 0,
                text: "사용자 수정".into(),
            },
        ]),
    )
    .unwrap()
    .0;
    let (_, _, next) = wa_core::command(&live, &command(operations)).unwrap();
    assert_eq!(
        next.iter().find(|o| o.id == label_id).unwrap().text,
        "원격 변경"
    );
    let mut removed = updated.clone();
    removed["objects"]
        .as_array_mut()
        .unwrap()
        .retain(|v| v["id"] != "label");
    let preview = preview_library(&removed, &next, "team", Some(&preview.library_id)).unwrap();
    let operations = library_operations(&next, &preview, false).unwrap();
    assert!(operations
        .iter()
        .any(|op| matches!(op,Operation::Patch{id,..}if id==label_id)));
    assert!(preview.record["removed"]
        .as_array()
        .unwrap()
        .contains(&json!("label")));
}
use base64::{engine::general_purpose::STANDARD, Engine};
