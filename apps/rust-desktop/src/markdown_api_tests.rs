//! Fresh-authority integration for the product's authenticated Markdown cache path.
use super::*;
use serde_json::json;
use std::{
    net::TcpListener,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};
use wa_client::{ApiClient, Connection, DocumentSession};

struct Owned(Child);
impl Drop for Owned {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn wait(mut check: impl FnMut() -> bool) {
    let began = Instant::now();
    while !check() {
        assert!(
            began.elapsed() < Duration::from_secs(20),
            "Markdown integration deadline"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}
fn render(context: &egui::Context, content: &mut Content, object: &Object) {
    let _ = context.run(egui::RawInput::default(), |context| {
        egui::CentralPanel::default().show(context, |ui| content.show(ui, object));
    });
}
#[test]
#[ignore = "actual isolated server, two Yrs clients and authenticated egui rendering; task rust:test -- real_markdown_asset_api -- --ignored --nocapture"]
fn real_markdown_asset_api() {
    let began = Instant::now();
    let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap();
    let private = tempfile::tempdir().unwrap();
    let binary = private.path().join("wa-server");
    std::fs::copy(root.join("target/debug/wa-server"), &binary).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    drop(listener);
    let mut command = Command::new(&binary);
    for (key, _) in std::env::vars().filter(|(key, _)| key.starts_with("WA_")) {
        command.env_remove(key);
    }
    let _server = Owned(
        command
            .args(["--bind", &address.to_string(), "--data-dir"])
            .arg(private.path().join("authority"))
            .args(["--web-dir", "/no-web-required"])
            .env("WA_PUBLIC_SIGNUP", "true")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let anonymous = ApiClient::new(format!("http://{address}")).unwrap();
    wait(|| anonymous.request("GET", "/api/health", None).is_ok());
    let password = format!("fixture-{}", uuid::Uuid::new_v4());
    let owner = anonymous.authenticated(
        anonymous
            .register("Owner", "owner@markdown.invalid", &password, None)
            .unwrap(),
    );
    let editor = anonymous.authenticated(
        anonymous
            .register("Editor", "editor@markdown.invalid", &password, None)
            .unwrap(),
    );
    let viewer = anonymous.authenticated(
        anonymous
            .register("Viewer", "viewer@markdown.invalid", &password, None)
            .unwrap(),
    );
    assert!(!editor.auth().unwrap().user.server_admin && !viewer.auth().unwrap().user.server_admin);
    let project = owner.create_project("Markdown assets").unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    owner
        .set_member(&project, "editor@markdown.invalid", "editor")
        .unwrap();
    owner
        .set_member(&project, "viewer@markdown.invalid", "viewer")
        .unwrap();
    let canvas = editor
        .create_canvas(&project, "Authenticated Markdown")
        .unwrap()["canvas"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let image = private.path().join("private-picture.png");
    image::RgbaImage::from_pixel(8, 8, image::Rgba([14, 180, 82, 255]))
        .save(&image)
        .unwrap();
    let asset = editor.upload_asset(&project, &image).unwrap()["asset"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let external = TcpListener::bind("127.0.0.1:0").unwrap();
    external.set_nonblocking(true).unwrap();
    let source = format!("# 문서\n\n![상대](/api/assets/{asset})\n\n![절대]({}api/assets/{asset})\n\n![외부](http://{}/must-not-fetch)\n\n![로컬](file:///private/must-not-read.png)", editor.endpoint(), external.local_addr().unwrap());
    editor.request("POST", &format!("/api/canvases/{canvas}/commands"), Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4().to_string(),"expectedRevision":null,"operations":[{"type":"create","object":{"id":"markdown","kind":"markdown","title":"첨부 원문","x":0,"y":0,"width":300,"height":300,"text":source,"data":{}}}]}))).unwrap();
    let mut a = DocumentSession::open(
        editor.clone(),
        &canvas,
        private.path().join("editor-profile"),
    )
    .unwrap();
    let mut b = DocumentSession::open(
        viewer.clone(),
        &canvas,
        private.path().join("viewer-profile"),
    )
    .unwrap();
    wait(|| {
        a.poll();
        b.poll();
        a.status().connection == Connection::Online
            && b.status().connection == Connection::Online
            && a.status().objects.len() == 1
            && b.status().objects.len() == 1
    });
    assert!(!b.editable());
    let mut contents = Vec::new();
    for (api, object) in [
        (&editor, &a.status().objects[0]),
        (&viewer, &b.status().objects[0]),
    ] {
        let context = egui::Context::default();
        egui_extras::install_image_loaders(&context);
        let mut content = Content::default();
        content.set_asset_scope(&context, api.endpoint(), &api.auth().unwrap().user.id, true);
        let mut references = wa_canvas::asset_references(std::slice::from_ref(object));
        references.extend(content.markdown_asset_references(object));
        for reference in references {
            if let Some(id) = reference.strip_prefix("/api/assets/") {
                content.loaded_asset(id.into(), api.asset(id).map_err(|e| e.to_string()));
            }
        }
        wait(|| {
            render(&context, &mut content, object);
            content
                .texture_pixels
                .values()
                .any(|pixels| pixels.pixels.contains(&Color32::from_rgb(14, 180, 82)))
        });
        assert_eq!(object.text, source);
        assert_eq!(content.assets.len(), 1);
        contents.push((context, content));
    }
    assert!(
        matches!(external.accept(), Err(error) if error.kind() == std::io::ErrorKind::WouldBlock)
    );
    owner
        .set_member(&project, "viewer@markdown.invalid", "none")
        .unwrap();
    wait(|| {
        b.poll();
        b.status().connection == Connection::Denied
    });
    let (context, content) = &mut contents[1];
    content.set_asset_scope(
        context,
        viewer.endpoint(),
        &viewer.auth().unwrap().user.id,
        false,
    );
    assert!(content.assets.is_empty() && content.texture_pixels.is_empty());
    assert!(viewer.asset(&asset).is_err());
    content.loaded_asset(asset.clone(), Ok(std::fs::read(&image).unwrap()));
    assert!(content.assets.is_empty());
    a.edit_text("markdown", "# 添付を削除\n\n이미지 없이 이어서 편집합니다.")
        .unwrap();
    wait(|| {
        a.poll();
        a.status().pending == 0
    });
    contents[0].1.retain_document(&a.status().objects);
    let (context, content) = &mut contents[0];
    render(context, content, &a.status().objects[0]);
    content.poll_widget_rasters();
    assert!(content.texture_pixels.is_empty());
    let output = std::env::var_os("WA_MARKDOWN_ASSET_EVIDENCE")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            root.join(format!(
                ".analysis/task-runs/rust-markdown-assets-api-{}.json",
                uuid::Uuid::new_v4()
            ))
        });
    if let Some(parent) = output.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(&output, serde_json::to_vec_pretty(&json!({"schema":1,"success":true,"elapsedMs":began.elapsed().as_millis(),"scope":"Fresh actual authority; editor and viewer Yrs sessions; real authenticated PNG bytes rendered by Content::show in headless egui. OS pointer/window and screen presentation are excluded.","cases":["non-admin editor and viewer render authenticated relative and same-endpoint absolute image","same scoped existing asset cache deduplicates source URLs","reference source and Yrs document unchanged by rendering","external HTTP listener receives no request","local file image never passed to a loader","viewer document write remains denied","membership revoke rejects real asset HTTP and clears decoded/private bytes","late pre-revoke asset result discarded","continued editor text update and removed image evict texture"],"contentSourceSha256":format!("{:x}", Sha256::digest(include_bytes!("content.rs"))),"markdownSourceSha256":format!("{:x}", Sha256::digest(include_bytes!("markdown_assets.rs"))),"testSourceSha256":format!("{:x}", Sha256::digest(include_bytes!("markdown_api_tests.rs"))),"lockSha256":format!("{:x}", Sha256::digest(include_bytes!("../../../Cargo.lock"))),"serverBinarySha256":format!("{:x}", Sha256::digest(std::fs::read(&binary).unwrap())),"testBinarySha256":format!("{:x}", Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"secrets":"No account credentials, asset URL or private profile printed"})).unwrap()).unwrap();
    println!("Markdown asset API evidence: {}", output.display());
}
