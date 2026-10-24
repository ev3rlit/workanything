use super::*;
#[test]
fn saved_png_fallback_preserves_source_and_reports_fresh_stale_legacy_and_missing() {
    let mut object:wa_core::Object=serde_json::from_value(serde_json::json!({"id":"shader","kind":"shader","x":0,"y":0,"width":16,"height":12,"text":DEFAULT_SHADER,"data":{"shader":{"namespace":"workanything.shader.v1","uniforms":{}}}})).unwrap();
    // These names are legal opaque extension data in the source, never trusted visuals.
    object.data["__materializedWidget"] = serde_json::json!("opaque plugin value");
    object.data["__nativeTextLayout"] = serde_json::json!({"plugin":"opaque"});
    let fingerprint = effect_fingerprint(&object, std::slice::from_ref(&object)).unwrap();
    let url = "/api/assets/explicit-shared-snapshot";
    object.data["effectSnapshot"] = serde_json::json!({"namespace":"workanything.effect-snapshot.v1","fingerprintVersion":2,"fingerprint":fingerprint,"url":url});
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
        2,
        2,
        image::Rgba([0, 255, 0, 255]),
    ))
    .write_to(&mut png, image::ImageFormat::Png)
    .unwrap();
    let asset = wa_canvas::Asset {
        reference: url.into(),
        mime: "image/png".into(),
        bytes: png.into_inner(),
    };
    let saved = render_saved_snapshots(
        std::slice::from_ref(&object),
        &[],
        std::slice::from_ref(&asset),
    )
    .unwrap();
    assert_eq!(saved.visuals.len(), 1);
    assert_eq!(
        saved.visuals[0]
            .data
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect::<Vec<_>>(),
        ["__materializedEffect"]
    );
    assert_eq!(saved.objects[0].kind, "frame");
    assert_eq!(saved.source[0].kind, "shader");
    assert!(saved.warnings.iter().any(|s| s.contains("원문과 일치")));
    assert_eq!(
        serde_json::to_value(saved.source).unwrap(),
        serde_json::to_value([&object]).unwrap()
    );
    object.text.push_str("\n// edited");
    let stale = render_saved_snapshots(
        std::slice::from_ref(&object),
        &[],
        std::slice::from_ref(&asset),
    )
    .unwrap();
    assert!(stale.warnings.iter().any(|s| s.contains("stale")));
    object.data["effectSnapshot"]
        .as_object_mut()
        .unwrap()
        .remove("fingerprintVersion");
    let legacy = render_saved_snapshots(
        std::slice::from_ref(&object),
        &[],
        std::slice::from_ref(&asset),
    )
    .unwrap();
    assert!(legacy.warnings.iter().any(|s| s.contains("legacyUnknown")));
    let missing = render_saved_snapshots(std::slice::from_ref(&object), &[], &[]).unwrap();
    assert!(missing.visuals.is_empty());
    assert_eq!(missing.objects[0].kind, "shader");
    assert!(missing.warnings.iter().any(|s| s.contains("효과는 미확인")));
    let bad = wa_canvas::Asset {
        bytes: b"<svg><script>private</script></svg>".to_vec(),
        ..asset
    };
    let invalid = render_saved_snapshots(std::slice::from_ref(&object), &[], &[bad]).unwrap();
    assert!(invalid.visuals.is_empty());
    assert!(invalid
        .warnings
        .iter()
        .any(|s| s.contains("읽지 못해 원본")));
}
#[test]
fn authoring_policy_is_finite_and_matches_existing_contract() {
    let stage = Stage {
        source: DEFAULT_SHADER.into(),
        uniforms: BTreeMap::new(),
    };
    assert!(validate(&stage).is_ok());
    for body in [
        "for(int i=0;i<1;i++){}",
        "while(true){}",
        "uniform float secret;",
        "#include x",
        "float a[10];",
        "discard;",
    ] {
        let mut stage = stage.clone();
        stage.source = format!("void mainImage(out vec4 c,in vec2 p){{{body}c=vec4(1.0);}}");
        assert!(validate(&stage).is_err(), "{body}");
    }
    let mut stage = stage.clone();
    stage
        .uniforms
        .insert("u_private".into(), serde_json::json!(1));
    assert!(validate(&stage).is_err());
    assert_eq!(dimensions(2048., 1024.).unwrap(), (1024, 512));
    assert!(dimensions(f64::NAN, 1.).is_err());
}
#[test]
fn effect_fingerprint_tracks_visual_sources_and_excludes_snapshot() {
    let shader = wa_core::Object {
        id: "shader".into(),
        kind: "shader".into(),
        title: "Shader".into(),
        x: 0.,
        y: 0.,
        width: 32.,
        height: 24.,
        z: 0.,
        color: "#fff".into(),
        parent_id: None,
        text: DEFAULT_SHADER.into(),
        data: serde_json::json!({"shader":{"namespace":"workanything.shader.v1","uniforms":{}}}),
        content_version: 1,
    };
    let a = effect_fingerprint(&shader, std::slice::from_ref(&shader)).unwrap();
    let mut b = shader.clone();
    b.data["effectSnapshot"] = serde_json::json!({"fingerprint":"old","url":"/api/assets/static"});
    assert_eq!(a, effect_fingerprint(&b, std::slice::from_ref(&b)).unwrap());
    b.text.push_str("\n// changed");
    assert_ne!(a, effect_fingerprint(&b, std::slice::from_ref(&b)).unwrap());
}
