use super::eventually;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{error::Error, path::Path};
use wa_device::DeviceService;
fn wait(device: &DeviceService, path: &str, id: &str) -> Value {
    let mut ready = Value::Null;
    eventually(|| {
        let value = device
            .request("GET", &format!("{path}/imports/{id}"), None)
            .unwrap();
        if value["status"] == "failed" {
            panic!("import fixture failed: {}", value["message"]);
        }
        let done = value["status"] == "ready";
        ready = value;
        done
    });
    ready
}
fn create(device: &DeviceService, path: &str, input: &Value) -> (String, Value) {
    let id = device
        .request("POST", &format!("{path}/imports"), Some(input))
        .unwrap()["jobId"]
        .as_str()
        .unwrap()
        .to_owned();
    let value = wait(device, path, &id);
    (id, value)
}
pub fn run(
    devices: [&DeviceService; 2],
    roots: [&Path; 2],
    canvas: &str,
    browser: &str,
) -> Result<Vec<&'static str>, Box<dyn Error>> {
    let [viewer, editor] = devices;
    let path = format!("/api/canvases/{canvas}/runtime");
    let html = r##"<!doctype html><meta charset="UTF-8"><link rel="stylesheet" href="style.css"><main id="fixture"><div id="box"><p id="text">함께 편집</p></div><svg id="vector" width="100" height="50"><g transform="translate(5,8)"><rect id="vector-rect" width="25" height="20" fill="#c04080"/></g></svg><img id="picture" src="pixel.png" alt="원본 이미지 설명"><script>document.body.innerHTML='SHOULD-NOT-EXECUTE'</script><input type=password value="IMPORT-PRIVATE-PASSWORD"></main>"##;
    let mut css="#fixture{position:absolute;left:100px;top:50px;width:400px;height:300px;background:#eee}#box{position:absolute;left:20px;top:30px;width:180px;height:80px}#text{position:absolute;left:15px;top:25px;margin:0;width:120px;height:24px;font-size:18px;color:#123456}#vector{position:absolute;left:50px;top:120px}#picture{position:absolute;left:220px;top:160px;width:40px;height:40px}".to_owned();
    let font = [
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    .into_iter()
    .find(|p| Path::new(p).is_file());
    if font.is_some() {
        css.push_str("@font-face{font-family:ImportFixture;src:url(fixture.ttf)}#text{font-family:ImportFixture}");
    }
    for root in roots {
        std::fs::write(root.join("import.html"), html)?;
        std::fs::write(root.join("style.css"), &css)?;
        std::fs::write(root.join("pixel.png"),STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZQAAAABJRU5ErkJggg==")?)?;
        if let Some(font) = font {
            std::fs::copy(font, root.join("fixture.ttf"))?;
        }
    }
    let input = json!({"kind":"local","source":"import.html","workspaceId":"same-logical-id","selector":"#fixture","confirm":true});
    eprintln!("Rust import fixture stage: viewer local HTML/CSS/font measurement");
    let (view_job, view) = create(viewer, &path, &input);
    let objects: Vec<wa_core::Object> = serde_json::from_value(view["report"]["objects"].clone())?;
    let computed = wa_canvas::layout_flattened(&objects)?;
    let text = computed.iter().find(|o| o.title == "text").unwrap();
    assert_eq!((text.x, text.y), (115., 135.));
    assert_eq!((text.width, text.height), (120., 24.));
    assert_eq!(text.text, "함께 편집");
    let svg = computed.iter().find(|o| o.kind == "frame").unwrap();
    assert_eq!((svg.x, svg.y), (130., 200.));
    let vector = computed.iter().find(|o| o.title == "vector-rect").unwrap();
    assert_eq!((vector.x, vector.y), (130., 200.));
    assert!(vector.data["design"]["path"]["pathD"]
        .as_str()
        .unwrap()
        .contains('5'));
    let image = computed.iter().find(|o| o.kind == "image").unwrap();
    assert_eq!(image.data["alt"], "원본 이미지 설명");
    assert!(image.data["url"]
        .as_str()
        .unwrap()
        .starts_with("wa-import://asset/"));
    assert!(view["report"]["warnings"]
        .as_array()
        .unwrap()
        .iter()
        .any(|w| w.as_str().unwrap().contains("실행·세션")));
    assert!(!serde_json::to_string(&view)?.contains("IMPORT-PRIVATE-PASSWORD"));
    assert!(!serde_json::to_string(&view)?.contains(roots[0].to_str().unwrap()));
    if font.is_some() {
        assert!(objects.iter().any(|o| o.kind == "font"
            && o.data["font"]["url"]
                .as_str()
                .is_some_and(|u| u.starts_with("wa-import://asset/"))));
    }
    let source = viewer.request("GET", &format!("{path}/imports/{view_job}/source"), None)?;
    assert!(source["source"]
        .as_str()
        .unwrap()
        .contains("IMPORT-PRIVATE-PASSWORD"));
    assert!(viewer
        .request(
            "POST",
            &format!("{path}/imports/{view_job}/assets"),
            Some(&json!({"confirm":true}))
        )
        .is_err());
    assert!(editor
        .request("GET", &format!("{path}/imports/{view_job}"), None)
        .is_err());
    eprintln!("Rust import fixture stage: editor local measurement and reviewed assets");
    let (edit_job, _) = create(editor, &path, &input);
    let published = editor.request(
        "POST",
        &format!("{path}/imports/{edit_job}/assets"),
        Some(&json!({"confirm":true,"includeOriginal":false})),
    )?;
    assert_eq!(published["documentChanged"], false);
    assert!(published["assets"]
        .as_array()
        .unwrap()
        .iter()
        .all(|a| a["url"].as_str().unwrap().starts_with("/api/assets/")));
    assert!(!serde_json::to_string(&published)?.contains("wa-import://"));
    let common = wa_core::Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: uuid::Uuid::new_v4().to_string(),
        expected_revision: None,
        operations: serde_json::from_value::<Vec<wa_core::Object>>(published["objects"].clone())?
            .into_iter()
            .map(|object| wa_core::Operation::Create { object })
            .collect(),
    };
    assert!(!common.operations.is_empty());
    let input = json!({"kind":"browser","browserId":browser,"selector":"button","confirm":true});
    eprintln!("Rust import fixture stage: owned live DOM measurement");
    let (browser_job, result) = create(viewer, &path, &input);
    assert!(result["report"]["objects"]
        .as_array()
        .unwrap()
        .iter()
        .any(|o| o["text"] == "Click"));
    let (_, figma) = create(
        viewer,
        &path,
        &json!({"kind":"figma","source":json!({"type":"FRAME","name":"Figma frame","absoluteBoundingBox":{"x":10,"y":20,"width":200,"height":100},"children":[{"type":"TEXT","name":"Figma label","characters":"Figma 한글","absoluteBoundingBox":{"x":30,"y":45,"width":100,"height":30}}]}).to_string(),"confirm":true}),
    );
    assert_eq!(figma["report"]["objects"][1]["text"], "Figma 한글");
    for (device, id) in [
        (viewer, view_job),
        (viewer, browser_job),
        (editor, edit_job),
    ] {
        device.request("DELETE", &format!("{path}/imports/{id}"), None)?;
        assert!(device
            .request("GET", &format!("{path}/imports/{id}/source"), None)
            .is_err());
    }
    std::fs::write(
        roots[0].parent().unwrap().join("outside.html"),
        "<p>OUTSIDE-PRIVATE</p>",
    )?;
    let bad = create_path_escape(viewer, &path);
    assert!(bad);
    Ok(vec![
        "rust-html-import-actual-cdp-nested-text-svg-bounds-match-common-layout",
        "rust-import-local-css-image-alt-and-font-portable-private-preview",
        "rust-import-viewer-cannot-publish-foreign-job-hidden-source-release",
        "rust-import-reviewed-assets-return-common-operations-without-document-side-effect",
        "rust-import-owned-browser-dom-and-figma-json-editable-layers",
    ])
}
fn create_path_escape(device: &DeviceService, path: &str) -> bool {
    let response=device.request("POST",&format!("{path}/imports"),Some(&json!({"kind":"local","source":"../outside.html","workspaceId":"same-logical-id","confirm":true}))).unwrap();
    let id = response["jobId"].as_str().unwrap();
    let mut failed = false;
    eventually(|| {
        failed = device
            .request("GET", &format!("{path}/imports/{id}"), None)
            .unwrap()["status"]
            == "failed";
        failed
    });
    failed
}
