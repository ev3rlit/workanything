use super::*;
use std::{
    io::{Read, Write},
    net::TcpListener,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};
use wa_client::{ApiClient, DocumentSession};
use wa_device::{DeviceConfig, DeviceService};

struct Owned(Child);
impl Drop for Owned {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn wait(mut condition: impl FnMut() -> bool) {
    let began = Instant::now();
    while !condition() {
        assert!(
            began.elapsed() < Duration::from_secs(20),
            "request integration deadline"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}
fn sync(a: &mut DocumentSession, b: &mut DocumentSession) {
    wait(|| {
        a.poll();
        b.poll();
        a.status().pending == 0
            && b.status().pending == 0
            && a.status().revision == b.status().revision
            && !a.status().objects.is_empty()
            && !b.status().objects.is_empty()
    });
}

#[test]
#[ignore = "actual isolated authority, own device and HTTP; task verify:rust-request"]
fn real_request_template_api() {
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
    let anon = ApiClient::new(format!("http://{address}")).unwrap();
    wait(|| anon.request("GET", "/api/health", None).is_ok());
    let password = format!("fixture-{}", uuid::Uuid::new_v4());
    let operator = anon.authenticated(
        anon.register("Operator", "operator@request.invalid", &password, None)
            .unwrap(),
    );
    let alice = anon.authenticated(
        anon.register("Alice", "alice@request.invalid", &password, None)
            .unwrap(),
    );
    let bob = anon.authenticated(
        anon.register("Bob", "bob@request.invalid", &password, None)
            .unwrap(),
    );
    let project = operator.create_project("Request review").unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    operator
        .set_member(&project, "alice@request.invalid", "editor")
        .unwrap();
    operator
        .set_member(&project, "bob@request.invalid", "editor")
        .unwrap();
    let canvas = alice.create_canvas(&project, "Shared request").unwrap()["canvas"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let fixture = TcpListener::bind("127.0.0.1:0").unwrap();
    fixture.set_nonblocking(true).unwrap();
    let url = format!(
        "http://{}/private-api?key=private-query",
        fixture.local_addr().unwrap()
    );
    let handler = std::thread::spawn(move || {
        let began = Instant::now();
        loop {
            match fixture.accept() {
                Ok((mut socket, _)) => {
                    socket
                        .set_read_timeout(Some(Duration::from_secs(3)))
                        .unwrap();
                    let mut bytes = Vec::new();
                    while !bytes.ends_with(b"\r\n\r\n") && bytes.len() < 8192 {
                        let mut byte = [0];
                        if socket.read(&mut byte).unwrap() == 0 {
                            break;
                        }
                        bytes.push(byte[0]);
                    }
                    let request = String::from_utf8(bytes).unwrap();
                    assert!(request.starts_with("GET /private-api?key=private-query "));
                    assert!(request
                        .to_lowercase()
                        .contains("authorization: private-header"));
                    let body = r#"{"public":"한국어","secret":"private-response"}"#;
                    write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
                    break;
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    assert!(began.elapsed() < Duration::from_secs(20));
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(error) => panic!("fixture: {error}"),
            }
        }
    });
    let object: Object=serde_json::from_value(json!({"id":"request-one","kind":"request","title":"API","x":0,"y":0,"width":400,"height":300,"z":0,"data":{"request":{"method":"GET","urlTemplate":public_url(&url),"snapshots":{}},"foreign":{"keep":true}}})).unwrap();
    alice.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4(),"operations":[{"type":"create","object":object}]}))).unwrap();
    let mut a = DocumentSession::open(
        alice.clone(),
        canvas.clone(),
        private.path().join("alice-cache"),
    )
    .unwrap();
    let mut b = DocumentSession::open(
        bob.clone(),
        canvas.clone(),
        private.path().join("bob-cache"),
    )
    .unwrap();
    sync(&mut a, &mut b);
    let (method, loaded) = template(&a.status().objects[0]).unwrap();
    assert_eq!(loaded, public_url(&url));
    let mut service = DeviceService::start(DeviceConfig {
        authority: alice.endpoint().into(),
        token: alice.auth().unwrap().token.clone(),
        profile_dir: private.path().join("device"),
        workspace_root: None,
        server_binary: binary.clone(),
        label: "Request own device".into(),
    })
    .unwrap();
    let result=service.client().request("POST",&format!("/api/canvases/{canvas}/runtime/http"),Some(&json!({"url":url,"method":method,"headers":{"Authorization":"private-header"},"confirmWrite":false}))).unwrap();
    handler.join().unwrap();
    assert_eq!(result["status"], 200);
    assert!(result["body"]
        .as_str()
        .unwrap()
        .contains("private-response"));
    let source = json!({"objectId":"request-one","method":method,"observedAt":chrono::Utc::now().to_rfc3339()});
    let before = alice.canvas(&canvas).unwrap().to_string();
    assert!(!before.contains("private-response"));
    let operation = snapshot_operation(
        &a.status().objects[0],
        &result,
        &source,
        r#"{"public":"한국어"}"#,
        &public_url(&url),
    )
    .unwrap();
    a.execute(vec![operation]).unwrap();
    sync(&mut a, &mut b);
    let snapshots = &b.status().objects[0].data["request"]["snapshots"];
    assert_eq!(snapshots.as_object().unwrap().len(), 1);
    assert_eq!(
        snapshots.as_object().unwrap().values().next().unwrap()["body"],
        r#"{"public":"한국어"}"#
    );
    let stored = alice.canvas(&canvas).unwrap().to_string();
    for secret in ["private-query", "private-header", "private-response"] {
        assert!(!stored.contains(secret));
    }
    b.execute(vec![crate::canvas::patch("request-one", "x", json!(47))])
        .unwrap();
    sync(&mut a, &mut b);
    a.undo().unwrap();
    sync(&mut a, &mut b);
    assert!(b.status().objects[0].data["request"]["snapshots"]
        .as_object()
        .unwrap()
        .is_empty());
    assert_eq!(b.status().objects[0].x, 47.);
    a.redo().unwrap();
    sync(&mut a, &mut b);
    operator
        .set_member(&project, "alice@request.invalid", "viewer")
        .unwrap();
    wait(|| {
        a.poll();
        !a.editable()
    });
    assert!(a
        .execute(vec![snapshot_operation(
            &a.status().objects[0],
            &result,
            &source,
            "blocked",
            ""
        )
        .unwrap()])
        .is_err());
    service.shutdown();
    use sha2::{Digest, Sha256};
    let hash =
        |path: &std::path::Path| format!("{:x}", Sha256::digest(std::fs::read(path).unwrap()));
    let evidence = json!({"status":"passed","scope":"real HTTP on own Rust device; shared template/snapshot operations through two Rust/Yrs participants; no native GUI claim","checks":["non-admin editor own HTTP without workspace","template method and public URL load","private header/query/response absent before and after explicit redacted snapshot","existing request snapshot format read by peer","personal undo preserves peer movement; redo","viewer cannot publish"],"elapsedSeconds":began.elapsed().as_secs_f64(),"serverSha256":hash(&binary),"testBinarySha256":hash(&std::env::current_exe().unwrap()),"sourceSha256":hash(&root.join("apps/rust-desktop/src/request_panel.rs")),"testSourceSha256":hash(&root.join("apps/rust-desktop/src/request_api_tests.rs"))});
    let path = root.join(".analysis/task-runs").join(format!(
        "rust-request-{}-{}.json",
        chrono::Utc::now().format("%Y%m%dT%H%M%SZ"),
        uuid::Uuid::new_v4()
    ));
    std::fs::write(&path, serde_json::to_vec_pretty(&evidence).unwrap()).unwrap();
    println!("근거: {}", path.display());
}
