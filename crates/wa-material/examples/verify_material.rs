use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap, error::Error, path::Path, sync::atomic::AtomicBool, time::Instant,
};
use wa_material::{Host, Raster, RenderRequest, Stage};
fn request(source: &str) -> RenderRequest {
    RenderRequest {
        width: 32.,
        height: 24.,
        stages: vec![Stage {
            source: source.into(),
            uniforms: BTreeMap::new(),
        }],
        time: 0.,
        pointer: [0.5, 0.5],
        content: None,
    }
}
fn image(result: &wa_material::RenderOutput) -> image::RgbaImage {
    image::load_from_memory(&STANDARD.decode(&result.png).unwrap())
        .unwrap()
        .to_rgba8()
}
fn host_source_sha() -> String {
    let mut digest = Sha256::new();
    for (name, bytes) in [
        ("lib.rs", include_bytes!("../src/lib.rs").as_slice()),
        ("render.rs", include_bytes!("../src/render.rs").as_slice()),
        ("model.rs", include_bytes!("../src/model.rs").as_slice()),
        ("host.rs", include_bytes!("../src/host.rs").as_slice()),
        ("gpu.rs", include_bytes!("../src/gpu.rs").as_slice()),
    ] {
        digest.update(name);
        digest.update([0]);
        digest.update(bytes);
    }
    format!("{:x}", digest.finalize())
}
fn binary_sha(path: &Path) -> Result<String, Box<dyn Error>> {
    #[cfg(target_os = "linux")]
    {
        // The debug binaries contain hundreds of MiB of DWARF. Use the pinned runtime's
        // optimized, streaming coreutils implementation for artifact bookkeeping;
        // unoptimized software SHA must not consume the GPU test's whole deadline.
        let output = std::process::Command::new("/usr/bin/sha256sum")
            .arg("--")
            .arg(path)
            .env_clear()
            .output()?;
        if !output.status.success() {
            return Err("binary SHA256 failed".into());
        }
        let digest = std::str::from_utf8(&output.stdout)?
            .split_whitespace()
            .next()
            .unwrap_or("");
        if digest.len() != 64 || !digest.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err("binary SHA256 format error".into());
        }
        Ok(digest.into())
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(format!("{:x}", Sha256::digest(std::fs::read(path)?)))
    }
}
fn verify(binary: &Path) -> Result<serde_json::Value, Box<dyn Error>> {
    let fixture_started = Instant::now();
    let host = Host::new(binary.into());
    let cancel = AtomicBool::new(false);
    let mut solid = request("void mainImage(out vec4 color, in vec2 coord){color=tint;}");
    solid.stages[0]
        .uniforms
        .insert("tint".into(), json!([0.2, 0.4, 0.8, 1.]));
    let output = host.render(&solid, &cancel)?;
    eprintln!(
        "Rust material fixture stage: native GPU ready ({:?})",
        fixture_started.elapsed()
    );
    assert_eq!(image(&output).get_pixel(10, 10).0, [51, 102, 204, 255]);
    let adapter = output.adapter.clone();
    let gradient=host.render(&request("void mainImage(out vec4 color, in vec2 coord){color=vec4(coord/u_resolution,0.0,1.0);}"),&cancel)?;
    let pixel = image(&gradient).get_pixel(2, 3).0;
    assert!(
        pixel[0] < 40 && pixel[1] < 50,
        "native coordinate orientation {pixel:?}"
    );
    let mut inputs=request("void mainImage(out vec4 color, in vec2 coord){color=vec4(u_time*0.1,u_pointer/u_resolution,1.0);}");
    inputs.time = 2.;
    inputs.pointer = [0.25, 0.75];
    assert_eq!(
        image(&host.render(&inputs, &cancel)?).get_pixel(10, 10).0,
        [51, 64, 191, 255]
    );
    let mut chain=request("void mainImage(out vec4 color, in vec2 coord){color=texture(u_content,coord/u_resolution)*vec4(0.5,1.0,1.0,1.0);}");
    chain.stages = vec![chain.stages[0].clone(); 4];
    chain.content = Some(Raster {
        width: 2,
        height: 2,
        rgba: STANDARD.encode([255, 0, 0, 255].repeat(4)),
    });
    let result = host.render(&chain, &cancel)?;
    assert_eq!(image(&result).get_pixel(10, 10).0, [16, 0, 0, 255]);
    assert!(host.render(&request("void mainImage(out vec4 color,in vec2 coord){for(int i=0;i<100;i++){color=vec4(1.0);}}"),&cancel).is_err());
    assert!(host
        .render(
            &request("void mainImage(out vec4 color,in vec2 coord){color=vec4(unknownSymbol);}"),
            &cancel
        )
        .is_err());
    assert!(host.render(&solid, &cancel).is_ok());
    let mut shader = wa_core::Object {
        id: "paint-shader".into(),
        kind: "shader".into(),
        title: "Native shader".into(),
        x: 0.,
        y: 0.,
        width: 32.,
        height: 24.,
        z: 0.,
        color: "#fff".into(),
        parent_id: None,
        text: "void mainImage(out vec4 color,in vec2 coord){color=vec4(1.0,0.0,0.0,1.0);}".into(),
        data: json!({"shader":{"namespace":"workanything.shader.v1","uniforms":{}}}),
        content_version: 1,
    };
    let mut effect = shader.clone();
    effect.id = "effect-shader".into();
    effect.text = chain.stages[0].source.clone();
    let mut shape = shader.clone();
    shape.id = "ellipse".into();
    shape.kind = "shape".into();
    shape.text.clear();
    shape.data = json!({"shape":"ellipse","design":{"fills":{"paint":{"id":"paint","type":"shader","shaderId":"paint-shader","order":0}},"shaderEffects":{"e1":{"id":"e1","shaderId":"effect-shader","order":0},"e2":{"id":"e2","shaderId":"effect-shader","order":1},"e3":{"id":"e3","shaderId":"effect-shader","order":2},"e4":{"id":"e4","shaderId":"effect-shader","order":3}}}});
    let scene = vec![shader.clone(), effect, shape.clone()];
    let standalone = wa_material::render_object(
        &host,
        &shader.id,
        &scene,
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    assert_eq!(image(&standalone).get_pixel(16, 12).0, [255, 0, 0, 255]);
    assert_eq!(standalone.bounds, Some([0., 0., 32., 24.]));
    let visual = wa_material::render_object(
        &host,
        "ellipse",
        &scene,
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    let pixels = image(&visual);
    assert_eq!(pixels.get_pixel(16, 12).0, [16, 0, 0, 255]);
    assert_eq!(pixels.get_pixel(0, 0).0[3], 0);
    let document = wa_material::render_export(
        &host,
        &scene,
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    assert_eq!(
        serde_json::to_value(&document.source)?,
        serde_json::to_value(&scene)?
    );
    assert_eq!(
        document
            .objects
            .iter()
            .find(|o| o.id == "ellipse")
            .unwrap()
            .kind,
        "shape"
    );
    shader.data["shader"]["uniforms"] = json!({"n":{"name":"amount","type":"number","variableId":"variable","value":0},"b":{"name":"enabled","type":"boolean","value":true},"c":{"name":"tint","type":"color","value":"#00ff00"}});
    shader.text =
        "void mainImage(out vec4 color,in vec2 coord){color=vec4(tint.rgb,enabled?amount:0.0);}"
            .into();
    let mut variable = shape;
    variable.id = "variable".into();
    variable.kind = "variable".into();
    variable.data = json!({"variable":{"type":"number","value":0.5}});
    let stage = wa_material::stage_for_shader(
        &shader,
        &[shader.clone(), variable],
        &json!({"mode":"light"}),
    )?;
    let mut uniform_request = request(&stage.source);
    uniform_request.stages = vec![stage];
    assert_eq!(
        image(&host.render(&uniform_request, &cancel)?)
            .get_pixel(10, 10)
            .0,
        [0, 255, 0, 128]
    );
    let mut identity = shader.clone();
    identity.id = "identity".into();
    identity.data = json!({"shader":{"namespace":"workanything.shader.v1","uniforms":{}}});
    identity.text =
        "void mainImage(out vec4 c,in vec2 p){c=texture(u_content,p/u_resolution);}".into();
    let mut frame = identity.clone();
    frame.id = "offset-frame".into();
    frame.kind = "frame".into();
    frame.x = 100.;
    frame.y = 80.;
    frame.color = "#00000000".into();
    frame.text.clear();
    frame.data = json!({"design":{"shaderEffects":{"identity":{"id":"identity","shaderId":"identity","order":0}}}});
    let mut child = frame.clone();
    child.id = "inside".into();
    child.kind = "shape".into();
    child.parent_id = Some(frame.id.clone());
    child.x = 108.;
    child.y = 86.;
    child.width = 8.;
    child.height = 8.;
    child.color = "#ff0000".into();
    child.data = json!({"shape":"rectangle"});
    let mut outside = child.clone();
    outside.id = "outside".into();
    outside.x = 140.;
    outside.color = "#0000ff".into();
    let cropped = wa_material::render_object(
        &host,
        &frame.id,
        &[
            identity.clone(),
            frame.clone(),
            child.clone(),
            outside.clone(),
        ],
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    let crop = image(&cropped);
    assert_eq!((crop.width(), crop.height()), (32, 24));
    assert_eq!(crop.get_pixel(9, 7).0, [255, 0, 0, 255]);
    assert_eq!(crop.get_pixel(23, 7).0[3], 0);
    frame.data["design"]["rotation"] = json!(90);
    frame.data["design"]["opacity"] = json!(0.5);
    let rotated = wa_material::render_object(
        &host,
        &frame.id,
        &[identity.clone(), frame.clone(), child.clone()],
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    let b = rotated.bounds.unwrap();
    for (actual, expected) in b.into_iter().zip([104., 76., 128., 108.]) {
        assert!((actual - expected).abs() < 0.00001, "rotated bounds {b:?}");
    }
    let rotated_image = image(&rotated);
    assert_eq!((rotated_image.width(), rotated_image.height()), (24, 32));
    assert_eq!(rotated_image.get_pixel(12, 12).0, [255, 0, 0, 128]);
    assert_eq!(rotated_image.get_pixel(0, 0).0[3], 0);
    assert!(rotated.covered_ids.contains(&frame.id) && rotated.covered_ids.contains(&child.id));
    let mut ancestor = frame.clone();
    ancestor.id = "clip-parent".into();
    ancestor.width = 24.;
    ancestor.height = 24.;
    ancestor.data = json!({"design":{"rotation":90,"layout":{"clip":true}}});
    frame.parent_id = Some(ancestor.id.clone());
    let clipped_scene = [identity.clone(), ancestor, frame.clone(), child.clone()];
    let clipped = wa_material::render_object(
        &host,
        &frame.id,
        &clipped_scene,
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    let b = clipped.bounds.unwrap();
    for (actual, expected) in b.into_iter().zip([100., 84., 124., 104.]) {
        assert!(
            (actual - expected).abs() < 0.00001,
            "ancestor clip bounds {b:?}"
        );
    }
    assert_eq!(image(&clipped).get_pixel(16, 14).0, [255, 0, 0, 128]);
    let local = clipped.local_snapshot.as_ref().unwrap();
    assert_eq!((local.width, local.height), (32, 24));
    let fallback =
        wa_material::render_snapshot(&frame.id, &clipped_scene, &STANDARD.decode(&local.png)?)?;
    assert_eq!(fallback.bounds, clipped.bounds);
    assert_eq!(image(&fallback).into_raw(), image(&clipped).into_raw());
    frame.parent_id = None;
    frame.data["design"]["rotation"] = json!(0);
    frame.data["design"]["opacity"] = json!(1);
    frame.data["design"]["shadows"] =
        json!({"shadow":{"x":8,"y":0,"blur":0,"spread":0,"color":"#00000080"}});
    let shadow = wa_material::render_object(
        &host,
        &frame.id,
        &[identity.clone(), frame.clone(), child.clone()],
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    assert!(shadow.bounds.unwrap()[2] > frame.x + frame.width);
    assert_eq!(image(&shadow).get_pixel(20, 9).0, [0, 0, 0, 128]);
    frame.data["design"]["shadows"] = json!({});
    let mut terminal = child.clone();
    eprintln!(
        "Rust material fixture stage: world transforms passed ({:?})",
        fixture_started.elapsed()
    );
    terminal.id = "private-terminal".into();
    terminal.kind = "terminal".into();
    terminal.data = json!({});
    let mut terminal_child = child.clone();
    terminal_child.id = "private-widget-child".into();
    terminal_child.parent_id = Some(terminal.id.clone());
    terminal_child.x = 110.;
    terminal_child.y = 88.;
    terminal_child.width = 2.;
    terminal_child.height = 2.;
    terminal_child.color = "#0000ff".into();
    let private_scene = [
        identity.clone(),
        frame.clone(),
        terminal.clone(),
        terminal_child,
    ];
    assert!(wa_material::render_object(
        &host,
        &frame.id,
        &private_scene,
        &[],
        wa_material::RenderInputs::default(),
        &cancel
    )
    .is_err());
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
        8,
        8,
        image::Rgba([0, 255, 0, 255]),
    ))
    .write_to(&mut png, image::ImageFormat::Png)?;
    let mut widget = wa_material::WidgetRaster {
        id: terminal.id.clone(),
        png: png.into_inner(),
        source_fingerprint: wa_material::effect_fingerprint(&terminal, &private_scene)?,
        binding_revision: "private-binding-1".into(),
    };
    let private = wa_material::render_object_private(
        &host,
        &frame.id,
        &private_scene,
        &[],
        &[widget.clone()],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    assert_eq!(image(&private).get_pixel(9, 7).0, [0, 255, 0, 255]);
    assert_eq!(image(&private).get_pixel(11, 9).0, [0, 0, 255, 255]);
    assert!(wa_material::render_export(
        &host,
        &private_scene,
        &[],
        wa_material::RenderInputs::default(),
        &cancel
    )
    .is_err());
    widget.source_fingerprint = "stale".into();
    assert!(wa_material::render_object_private(
        &host,
        &frame.id,
        &private_scene,
        &[],
        &[widget],
        wa_material::RenderInputs::default(),
        &cancel
    )
    .is_err());
    let mut component = frame.clone();
    component.id = "component".repeat(12);
    component.kind = "component".into();
    component.x = 0.;
    component.y = 0.;
    component.data = json!({});
    let mut component_child = child.clone();
    component_child.id = "child".repeat(20);
    component_child.parent_id = Some(component.id.clone());
    component_child.x = 8.;
    component_child.y = 6.;
    component_child.data = json!({"shape":"rectangle","design":{"shaderEffects":{"identity":{"id":"identity","shaderId":"identity","order":0}}}});
    let mut instance = frame.clone();
    instance.id = "instance".repeat(14);
    instance.kind = "instance".into();
    instance.data = json!({"instance":{"sourceId":component.id},"design":{"rotation":90}});
    let instance_scene = [
        identity.clone(),
        component,
        component_child,
        instance.clone(),
    ];
    let instanced = wa_material::render_object(
        &host,
        &instance.id,
        &instance_scene,
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    assert_eq!(image(&instanced).get_pixel(12, 12).0, [255, 0, 0, 255]);
    let exported = wa_material::render_export(
        &host,
        &instance_scene,
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    assert!(exported
        .visuals
        .iter()
        .any(|o| o.id.starts_with(&instance.id) && o.id.len() > 128));
    assert_eq!(
        serde_json::to_value(exported.source)?,
        serde_json::to_value(&instance_scene)?
    );
    let mut script = frame.clone();
    script.id = "script".into();
    script.kind = "script".into();
    script.text =
        "return [{id:'child',kind:'shape',x:8,y:6,width:8,height:8,color:'#ff0000'}];".into();
    let previews = wa_canvas::script_objects(
        &script,
        &[json!({"id":"child","kind":"shape","x":8,"y":6,"width":8,"height":8,"color":"#ff0000"})],
    )?;
    let mut raw = vec![identity.clone(), script.clone()];
    for i in 0..4998 {
        let mut filler = child.clone();
        filler.id = format!("filler-{i}");
        filler.parent_id = None;
        filler.data = json!({});
        raw.push(filler);
    }
    let scripted = wa_material::render_preview(
        &host,
        &script.id,
        wa_material::PreviewDocument {
            objects: &raw,
            previews: &previews,
            assets: &[],
            widgets: &[],
        },
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    assert_eq!(image(&scripted).get_pixel(9, 7).0, [255, 0, 0, 255]);
    let scripted_export = wa_material::render_export_with_previews(
        &host,
        &raw,
        &previews,
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    assert_eq!(scripted_export.source.len(), 5000);
    assert_eq!(scripted_export.objects.len(), 5000);
    assert_eq!(scripted_export.previews.len(), 1);
    assert_eq!(scripted_export.source[1].kind, "script");
    assert_eq!(
        serde_json::to_value(scripted_export.source)?,
        serde_json::to_value(&raw)?
    );
    // Authenticated assets are bytes in a private binding map, never large
    eprintln!(
        "Rust material fixture stage: Script and instance passed ({:?})",
        fixture_started.elapsed()
    );
    // data URIs inserted into the 1MiB-bounded shared object data field.
    let mut noise = image::RgbaImage::new(600, 600);
    let mut seed = 11u32;
    for pixel in noise.pixels_mut() {
        let mut rgb = [0u8; 4];
        for channel in &mut rgb[..3] {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            *channel = seed as u8;
        }
        rgb[3] = 255;
        *pixel = image::Rgba(rgb);
    }
    let mut encoded = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(noise).write_to(&mut encoded, image::ImageFormat::Png)?;
    let asset = wa_canvas::Asset {
        reference: "/api/assets/large-reviewed-image".into(),
        mime: "image/png".into(),
        bytes: encoded.into_inner(),
    };
    assert!(asset.bytes.len() > 1024 * 1024);
    let mut photo = child.clone();
    photo.id = "large-authenticated-photo".into();
    photo.kind = "image".into();
    photo.x = frame.x;
    photo.y = frame.y;
    photo.width = frame.width;
    photo.height = frame.height;
    photo.data = json!({"url":asset.reference});
    let photo_scene = [identity.clone(), frame.clone(), photo];
    let source = serde_json::to_value(&photo_scene)?;
    let actual = wa_material::render_object(
        &host,
        &frame.id,
        &photo_scene,
        std::slice::from_ref(&asset),
        wa_material::RenderInputs::default(),
        &cancel,
    )?;
    let bindings = BTreeMap::from([(
        asset.reference.clone(),
        format!("data:image/png;base64,{}", STANDARD.encode(&asset.bytes)),
    )]);
    let expected_layer =
        wa_canvas::native_render_layer_with_assets(&photo_scene, &[], &frame.id, &[], &bindings)?;
    let expected =
        image::load_from_memory(&wa_render::Rasterizer::default().svg(&expected_layer.svg, 1.)?)?
            .to_rgba8();
    let actual = image(&actual);
    assert_eq!(actual.dimensions(), expected.dimensions());
    assert!(actual
        .as_raw()
        .iter()
        .zip(expected.as_raw())
        .all(|(a, b)| a.abs_diff(*b) <= 2));
    assert_eq!(serde_json::to_value(&photo_scene)?, source);
    eprintln!(
        "Rust material fixture stage: large asset passed ({:?})",
        fixture_started.elapsed()
    );
    let mut text_frame = frame.clone();
    text_frame.id = "wrapped-text-frame".into();
    text_frame.width = 160.;
    text_frame.height = 100.;
    text_frame.data = json!({"design":{"layout":{"clip":true},"typography":{"family":"sans-serif","size":18,"lineHeight":1.4,"align":"center"},"shaderEffects":{"identity":{"id":"identity","shaderId":"identity","order":0}}}});
    let mut paragraph = child.clone();
    paragraph.id = "wrapped-text-content".into();
    paragraph.kind = "text".into();
    paragraph.parent_id = Some(text_frame.id.clone());
    paragraph.x = text_frame.x + 8.;
    paragraph.y = text_frame.y + 4.;
    paragraph.width = 144.;
    paragraph.height = 92.;
    paragraph.text = "Font backed wrapping retains actual baselines and inherited typography inside GPU content.".into();
    paragraph.data = json!({});
    let text_scene = [identity.clone(), text_frame.clone(), paragraph.clone()];
    let mut cpu = wa_render::Rasterizer::default();
    cpu.fonts(&[], &text_scene)?;
    let layouts = cpu.layout_text(&wa_canvas::text_specs(&text_scene, &[])?)?;
    assert!(layouts[&paragraph.id].lines.len() > 1);
    assert!(layouts[&paragraph.id]
        .lines
        .windows(2)
        .all(|pair| pair[1].y > pair[0].y));
    paragraph.data["__nativeTextLayout"] = serde_json::to_value(&layouts[&paragraph.id])?;
    let layer =
        wa_canvas::native_render_layer_with_visuals(&text_scene, &text_frame.id, &[paragraph])?;
    let expected = image::load_from_memory(&cpu.svg(&layer.svg, 1.)?)?.to_rgba8();
    assert!(expected
        .pixels()
        .any(|pixel| pixel[0] < 160 && pixel[1] < 160 && pixel[2] < 160));
    let actual = image(&wa_material::render_object(
        &host,
        &text_frame.id,
        &text_scene,
        &[],
        wa_material::RenderInputs::default(),
        &cancel,
    )?);
    assert_eq!(actual.dimensions(), expected.dimensions());
    assert!(actual
        .as_raw()
        .iter()
        .zip(expected.as_raw())
        .all(|(a, b)| a.abs_diff(*b) <= 2));
    eprintln!(
        "Rust material fixture stage: wrapped typography passed ({:?})",
        fixture_started.elapsed()
    );
    host.shutdown();
    eprintln!(
        "Rust material fixture stage: worker shut down ({:?})",
        fixture_started.elapsed()
    );
    assert!(host.render(&solid, &cancel).is_err());
    let mut frozen_scene = private_scene.to_vec();
    let fingerprint = wa_material::effect_fingerprint(&frozen_scene[1], &frozen_scene)?;
    frozen_scene[1].data["effectSnapshot"] = json!({"namespace":"workanything.effect-snapshot.v1","fingerprintVersion":2,"fingerprint":fingerprint,"url":"/api/assets/reviewed-static"});
    let saved_png = STANDARD.decode(&private.local_snapshot.as_ref().unwrap().png)?;
    let saved = wa_material::render_saved_snapshots(
        &frozen_scene,
        &[],
        &[wa_canvas::Asset {
            reference: "/api/assets/reviewed-static".into(),
            mime: "image/png".into(),
            bytes: saved_png,
        }],
    )?;
    eprintln!(
        "Rust material fixture stage: shared fallback materialized ({:?})",
        fixture_started.elapsed()
    );
    assert_eq!(
        serde_json::to_value(&saved.source)?,
        serde_json::to_value(&frozen_scene)?
    );
    assert!(saved
        .warnings
        .iter()
        .any(|w| w.contains("새 live 효과 렌더링")));
    assert!(saved.warnings.iter().any(|w| w.contains("원문과 일치")));
    let layer =
        wa_canvas::native_render_layer_with_visuals(&saved.objects, &frame.id, &saved.visuals)?;
    let png = wa_render::Rasterizer::default().svg(&layer.svg, 1.)?;
    let static_pixels = image::load_from_memory(&png)?.to_rgba8();
    assert_eq!(static_pixels.get_pixel(9, 7).0, [0, 255, 0, 255]);
    assert_eq!(static_pixels.get_pixel(11, 9).0, [0, 0, 255, 255]);
    eprintln!(
        "Rust material fixture stage: shared fallback pixels passed ({:?})",
        fixture_started.elapsed()
    );
    let mut cases = vec![
        "real-native-gpu-glsl-naga-solid-color-uniform-png-readback",
        "standalone-shader-canvas-object-produces-native-frame-with-original-source-preserved",
        "native-top-left-coordinates-time-and-pointer-inputs",
        "content-texture-four-stage-ordered-effect-chain",
        "finite-policy-and-actual-glsl-errors-rejected-worker-recovery",
        "explicit-shutdown-revokes-native-worker",
        "native-shader-paint-clipped-ellipse-and-four-effects-compose-through-cpu-content",
        "fresh-export-materialization-preserves-original-source-separate-from-private-frames",
        "existing-typed-variable-color-and-boolean-uniforms-render-real-gpu-pixels",
        "offset-subtree-fixed-crop-does-not-stretch-overflowing-child-content",
        "local-content-identity-applies-own-rotation-and-opacity-once-with-world-bounds",
        "ancestor-rotation-and-clip-preserved-after-local-gpu-content",
        "own-outer-shadow-extents-and-pixels-survive-gpu-content-effect",
        "object-local-shared-snapshot-recomposes-identical-world-pixels-without-gpu",
        "private-live-widget-pixels-enter-preview-only-and-stale-source-is-rejected",
        "long-instance-virtual-child-effect-overrides-remain-separate-from-original-document",
        "full-5000-object-document-plus-approved-script-preview-has-independent-gpu-export-budget",
        "authenticated-image-above-shared-data-limit-binds-only-after-raw-validation-with-identical-gpu-pixels",
        "font-backed-wrapped-text-local-baselines-and-inherited-typography-match-cpu-after-gpu-content",
        "explicit-shared-png-fallback-works-after-worker-shutdown-with-source-and-widget-children-preserved",
    ];
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("wa-material-deadline-{}", std::process::id()));
        std::fs::create_dir(&dir)?;
        let path = if let Some(path) = std::env::var_os("WA_MATERIAL_STALL_FIXTURE") {
            path.into()
        } else {
            let path = dir.join("fixture");
            std::fs::write(&path, include_bytes!("../tests/stall-fixture.sh"))?;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))?;
            path
        };
        let fixture = Host::new(path);
        let start = Instant::now();
        eprintln!(
            "Rust material fixture stage: verified stall worker starting ({:?})",
            fixture_started.elapsed()
        );
        assert!(fixture.render(&solid, &cancel).is_err());
        assert!((2800..4500).contains(&start.elapsed().as_millis()));
        assert!(
            dir.join("started").is_file(),
            "stalled worker did not execute"
        );
        let child: u32 = std::fs::read_to_string(dir.join("child"))?.trim().parse()?;
        let state = std::process::Command::new("/bin/ps")
            .args(["-p", &child.to_string(), "-o", "stat="])
            .output()?;
        let state = String::from_utf8_lossy(&state.stdout);
        assert!(
            state.trim().is_empty() || state.trim().starts_with('Z'),
            "stalled child still executes: {state}"
        );
        drop(fixture);
        eprintln!(
            "Rust material fixture stage: verified stall worker closed ({:?})",
            fixture_started.elapsed()
        );
        std::fs::remove_dir_all(dir)?;
        cases.push("owned-stalled-worker-hard-deadline-process-group-cleanup");
    }
    eprintln!(
        "Rust material fixture stage: hashing frozen binaries ({:?})",
        fixture_started.elapsed()
    );
    let verifier_sha = binary_sha(&std::env::current_exe()?)?;
    let worker_sha = binary_sha(binary)?;
    eprintln!(
        "Rust material fixture stage: frozen binary hashes recorded ({:?})",
        fixture_started.elapsed()
    );
    Ok(
        json!({"schemaVersion":1,"status":"passed","platform":std::env::consts::OS,"adapter":adapter,"verifierSha256":verifier_sha,"verifierSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("verify_material.rs"))),"hostSourceSha256":host_source_sha(),"workerSha256":worker_sha,"cases":cases,"limits":["Actual native GPU pixels and isolated worker; egui GUI and exported document snapshots are separate","No historical WebGL proof reused"]}),
    )
}
fn main() {
    let args: Vec<_> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("verify WORKER EVIDENCE");
        std::process::exit(2);
    }
    let result = std::panic::catch_unwind(|| verify(Path::new(&args[1])));
    let (success, value) = match result {
        Ok(Ok(v)) => (true, v),
        Ok(Err(e)) => (false, json!({"status":"failed","error":e.to_string()})),
        Err(_) => (
            false,
            json!({"status":"failed","error":"material assertion failed"}),
        ),
    };
    let path = Path::new(&args[2]);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, serde_json::to_vec_pretty(&value).unwrap()).unwrap();
    println!("{}", serde_json::to_string_pretty(&value).unwrap());
    if !success {
        std::process::exit(1);
    }
}
