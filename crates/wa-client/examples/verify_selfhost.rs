//! Two native Rust transports against a separately installed Linux authority.
//! The Python task owns TLS, container installation and offline backup/restore.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, Write},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use wa_client::{ApiClient, Connection, DocumentSession};
use wa_core::{Object, Operation};
use wa_device::{DeviceConfig, DeviceService};

fn until(mut condition: impl FnMut() -> bool) {
    let started = Instant::now();
    while !condition() {
        assert!(
            started.elapsed() < Duration::from_secs(30),
            "fixture condition timed out"
        );
        std::thread::sleep(Duration::from_millis(25));
    }
}
fn converge(a: &mut DocumentSession, b: &mut DocumentSession) {
    until(|| {
        a.poll();
        b.poll();
        a.mark_presented();
        b.mark_presented();
        a.status().connection == Connection::Online
            && b.status().connection == Connection::Online
            && a.status().pending == 0
            && b.status().pending == 0
            && !a.status().objects.is_empty()
            && serde_json::to_value(&a.status().objects).unwrap()
                == serde_json::to_value(&b.status().objects).unwrap()
    });
}
fn object(id: &str, kind: &str, data: Value) -> Object {
    serde_json::from_value(json!({"id":id,"kind":kind,"title":id,"x":10,"y":20,"width":300,"height":200,"text":"자체 호스팅🙂","data":data,"contentVersion":1})).unwrap()
}
fn two_edits(a: &mut DocumentSession, b: &mut DocumentSession, phase: &str) {
    a.execute(vec![Operation::TextInsert {
        id: "shared".into(),
        index: 0,
        text: format!("A-{phase}-"),
    }])
    .unwrap();
    b.execute(vec![Operation::TextInsert {
        id: "shared".into(),
        index: 0,
        text: format!("B-{phase}-"),
    }])
    .unwrap();
    converge(a, b);
    let text = &a
        .status()
        .objects
        .iter()
        .find(|o| o.id == "shared")
        .unwrap()
        .text;
    assert!(text.contains(&format!("A-{phase}-")) && text.contains(&format!("B-{phase}-")));
    assert!(a.status().storage.is_some() && b.status().storage.is_some());
    a.flush().unwrap();
    b.flush().unwrap();
}
fn soak(a: &mut DocumentSession, b: &mut DocumentSession, seconds: u64) -> Value {
    let began = Instant::now();
    let mut rounds = 0;
    let mut times = Vec::new();
    while began.elapsed() < Duration::from_secs(seconds) {
        let sent = Instant::now();
        two_edits(a, b, &format!("soak-{rounds}"));
        times.push(sent.elapsed().as_micros() as u64);
        rounds += 1;
        let interval = Instant::now();
        while interval.elapsed() < Duration::from_secs(3)
            && began.elapsed() < Duration::from_secs(seconds)
        {
            a.poll();
            b.poll();
            assert_eq!(
                a.status().connection,
                Connection::Online,
                "TLS soak first connection changed"
            );
            assert_eq!(
                b.status().connection,
                Connection::Online,
                "TLS soak second connection changed"
            );
            assert!(
                a.status().error.is_empty() && b.status().error.is_empty(),
                "TLS soak transport error"
            );
            std::thread::sleep(Duration::from_millis(25));
        }
    }
    times.sort_unstable();
    json!({"requestedSeconds":seconds,"measuredMs":began.elapsed().as_millis(),"bidirectionalRounds":rounds,"pollResolutionMs":25,"observedRoundP50Us":times[times.len()/2],"observedRoundMaxUs":times.last(),"connectionAndErrorChecks":"Every idle poll at 25ms; each round must converge with both storage ACKs"})
}
fn signal(name: &str) {
    println!("{name}");
    std::io::stdout().flush().unwrap();
}
fn instruction(expected: &str) {
    let line = std::io::stdin().lock().lines().next().unwrap().unwrap();
    assert_eq!(line, expected);
}
fn private_json(path: &Path, value: &Value) {
    let mut options = std::fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).unwrap();
    file.write_all(value.to_string().as_bytes()).unwrap();
    file.sync_all().unwrap();
}
fn main() {
    let started = Instant::now();
    let config_path = PathBuf::from(std::env::args_os().nth(1).unwrap());
    let output = PathBuf::from(std::env::args_os().nth(2).unwrap());
    let config: Value = serde_json::from_slice(&std::fs::read(&config_path).unwrap()).unwrap();
    let private = config_path.parent().unwrap();
    let endpoint = config["endpoint"].as_str().unwrap();
    let anon = ApiClient::new(endpoint).unwrap();
    if std::env::args().any(|s| s == "--untrusted-probe") {
        assert!(
            anon.request("GET", "/api/health", None).is_err(),
            "untrusted CA accepted"
        );
        signal("UNTRUSTED_REJECTED");
        return;
    }
    until(|| anon.request("GET", "/api/ready", None).is_ok());
    assert!(
        ApiClient::new(endpoint.replace("localhost", "127.0.0.1"))
            .unwrap()
            .request("GET", "/api/health", None)
            .is_err(),
        "wrong TLS hostname accepted"
    );
    let password = format!("fixture-{}", uuid::Uuid::new_v4());
    let register = |name: &str, email: &str| anon.register(name, email, &password, None).unwrap();
    let owner_auth = register("Project owner", "owner@rust-selfhost.invalid");
    let first_auth = register("Rust first", "first@rust-selfhost.invalid");
    let second_auth = register("Rust second", "second@rust-selfhost.invalid");
    let outsider = anon.authenticated(register("Outsider", "outside@rust-selfhost.invalid"));
    assert!(
        !owner_auth.user.server_admin
            && !first_auth.user.server_admin
            && !second_auth.user.server_admin
    );
    let owner = anon.authenticated(owner_auth);
    let first = anon.authenticated(first_auth.clone());
    let second = anon.authenticated(second_auth.clone());
    let project = owner.create_project("독립 Linux Rust 자체 호스팅").unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    owner
        .set_member(&project, &first_auth.user.email, "editor")
        .unwrap();
    owner
        .set_member(&project, &second_auth.user.email, "editor")
        .unwrap();
    let canvas = owner
        .create_canvas(&project, "정지 백업과 새 볼륨 복원")
        .unwrap()["canvas"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut a = DocumentSession::open(first.clone(), &canvas, private.join("first-cache")).unwrap();
    let mut b =
        DocumentSession::open(second.clone(), &canvas, private.join("second-cache")).unwrap();
    until(|| {
        a.poll();
        b.poll();
        a.status().connection == Connection::Online && b.status().connection == Connection::Online
    });
    assert_eq!(a.status().role, "editor");
    assert_eq!(b.status().role, "editor");
    let manifest: Value = serde_json::from_str(include_str!(
        "../../wa-server/tests/fixtures/device-review-v1.json"
    ))
    .unwrap();
    owner
        .request("POST", "/api/plugins", Some(&manifest))
        .unwrap();
    a.execute(vec![
        Operation::Create {
            object: object(
                "shared",
                "sticky",
                json!({"foreignNamespace":{"preserved":true}}),
            ),
        },
        Operation::Create {
            object: object(
                "plugin",
                "plugin:org.workanything.device-review",
                json!({"pluginVersion":"1.0.0"}),
            ),
        },
        Operation::Create {
            object: object(
                "unknown",
                "plugin:org.not.installed",
                json!({"original":"누락 확장 원문 보존"}),
            ),
        },
    ])
    .unwrap();
    converge(&mut a, &mut b);
    two_edits(&mut a, &mut b, "installed");
    let tls_soak = soak(&mut a, &mut b, config["soakSeconds"].as_u64().unwrap());
    let png = STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO9sAAAAASUVORK5CYII=").unwrap();
    let asset = first
        .upload_bytes(&project, "shared.png", "image/png", png.clone())
        .unwrap()["asset"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    a.execute(vec![Operation::Create {
        object: object("shared-image", "image", json!({"assetId":asset})),
    }])
    .unwrap();
    converge(&mut a, &mut b);
    assert_eq!(
        second
            .bytes(&format!("/api/assets/{asset}"), 1024)
            .unwrap()
            .0,
        png
    );
    assert!(outsider
        .bytes(&format!("/api/assets/{asset}"), 1024)
        .is_err());
    assert!(outsider.canvas(&canvas).is_err());

    let workspace = private.join(format!("private-path-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&workspace).unwrap();
    let secret_content = format!("private-file-{}", uuid::Uuid::new_v4());
    std::fs::write(workspace.join("private.txt"), &secret_content).unwrap();
    let device_config = || DeviceConfig {
        authority: endpoint.into(),
        token: first_auth.token.clone(),
        profile_dir: private.join("device-profile"),
        workspace_root: Some(workspace.clone()),
        server_binary: PathBuf::from(config["serverBinary"].as_str().unwrap()),
        label: "Fixture personal device".into(),
    };
    let mut service = DeviceService::start(device_config()).unwrap();
    let device = service.client();
    let runtime = format!("/api/canvases/{canvas}/runtime");
    let workspace_id = format!("private-workspace-{}", uuid::Uuid::new_v4());
    device
        .request(
            "POST",
            &format!("{runtime}/workspaces"),
            Some(&json!({"workspaceId":workspace_id,"path":workspace})),
        )
        .unwrap();
    let connection = device
        .request(
            "POST",
            &format!("{runtime}/connections"),
            Some(&json!({"engine":"postgres","dsn":config["dsn"],"tls":"disabled"})),
        )
        .unwrap()["connectionId"]
        .as_str()
        .unwrap()
        .to_owned();
    device
        .request(
            "GET",
            &format!("{runtime}/connections/{connection}/catalog"),
            None,
        )
        .unwrap();
    let terminal = device
        .request(
            "POST",
            &format!("{runtime}/terminals"),
            Some(&json!({"workspaceId":workspace_id,"shell":"sh"})),
        )
        .unwrap()["session"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let process_marker = format!("private_process_{}", uuid::Uuid::new_v4().simple());
    let pid_file = workspace.join("process.pid");
    device
        .request(
            "POST",
            &format!("{runtime}/terminals/{terminal}/input"),
            Some(&json!({"text":format!("echo $$ > process.pid; {process_marker}=1 sleep 300\n")})),
        )
        .unwrap();
    until(|| pid_file.is_file());
    let process_id: u32 = std::fs::read_to_string(&pid_file)
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    let grant = device.request("POST", &format!("{runtime}/extensions/grants"), Some(&json!({"objectId":"plugin","operation":{"type":"workspace.read","workspaceId":workspace_id,"path":"private.txt"},"confirm":true}))).unwrap()["grantId"].as_str().unwrap().to_owned();
    assert_eq!(
        device
            .request("GET", &format!("{runtime}/connections"), None)
            .unwrap()["connections"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(second
        .request(
            "POST",
            &format!("{runtime}/workspaces"),
            Some(&json!({"workspaceId":"not-authority","path":"/"}))
        )
        .is_err());
    owner
        .set_member(&project, &second_auth.user.email, "viewer")
        .unwrap();
    until(|| {
        b.poll();
        b.status().role == "viewer"
    });
    assert!(b
        .execute(vec![Operation::TextInsert {
            id: "shared".into(),
            index: 0,
            text: "forbidden".into()
        }])
        .is_err());
    let document = first.canvas(&canvas).unwrap();
    let history = first
        .request("GET", &format!("/api/canvases/{canvas}/history"), None)
        .unwrap();
    let sentinels = json!([
        config["dsn"],
        config["dbPassword"],
        workspace.to_string_lossy(),
        secret_content,
        workspace_id,
        process_marker,
        connection,
        terminal,
        grant
    ]);
    private_json(&private.join("private-sentinels.json"), &sentinels);
    for value in sentinels.as_array().unwrap() {
        assert!(!document.to_string().contains(value.as_str().unwrap()));
    }
    private_json(
        &output.join("installed.json"),
        &json!({"success":true,"nonAdminEditors":2,"tlsWss":true,"simultaneousYrsEdits":true,"privatePostgresConnectionCreated":true,"privatePtyProcessStarted":true,"privateGrantCreatedNotExecuted":true,"authorityExecutionDenied":true,"viewerAndOutsiderAcl":true,"assetSha256":format!("{:x}",Sha256::digest(&png))}),
    );
    drop(a);
    drop(b);
    signal("INSTALL_READY");
    instruction("RESTORED");
    service.shutdown();
    drop(device);
    drop(service);
    until(|| {
        !std::process::Command::new("kill")
            .args(["-0", &process_id.to_string()])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap()
            .success()
    });
    let first = anon.authenticated(anon.login(&first_auth.user.email, &password).unwrap());
    let second = anon.authenticated(anon.login(&second_auth.user.email, &password).unwrap());
    let owner = anon.authenticated(
        anon.login("owner@rust-selfhost.invalid", &password)
            .unwrap(),
    );
    let restored = first.canvas(&canvas).unwrap();
    assert_eq!(document["objects"], restored["objects"]);
    assert_eq!(document["revision"], restored["revision"]);
    assert_eq!(
        history,
        first
            .request("GET", &format!("/api/canvases/{canvas}/history"), None)
            .unwrap()
    );
    assert_eq!(second.canvas(&canvas).unwrap()["role"], "viewer");
    assert!(second.request("POST", &format!("/api/canvases/{canvas}/commands"), Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4(),"operations":[{"type":"delete","id":"shared"}]}))).is_err());
    assert!(outsider.canvas(&canvas).is_err());
    assert_eq!(
        second
            .bytes(&format!("/api/assets/{asset}"), 1024)
            .unwrap()
            .0,
        png
    );
    assert!(
        owner.request("GET", "/api/plugins", None).unwrap()["plugins"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == manifest["id"])
    );
    let mut restarted_device = DeviceService::start(DeviceConfig {
        token: first.auth().unwrap().token.clone(),
        ..device_config()
    })
    .unwrap();
    let client = restarted_device.client();
    for (resource, field) in [
        ("workspaces", "workspaces"),
        ("connections", "connections"),
        ("terminals", "sessions"),
        ("extensions/grants", "grants"),
    ] {
        assert!(
            client
                .request("GET", &format!("{runtime}/{resource}"), None)
                .unwrap()[field]
                .as_array()
                .unwrap()
                .is_empty(),
            "private resources restored unexpectedly"
        );
    }
    owner
        .set_member(&project, &second_auth.user.email, "editor")
        .unwrap();
    let mut a =
        DocumentSession::open(first, &canvas, private.join("restored-first-fresh-cache")).unwrap();
    let mut b = DocumentSession::open(second, &canvas, private.join("restored-second-fresh-cache"))
        .unwrap();
    converge(&mut a, &mut b);
    two_edits(&mut a, &mut b, "restored");
    restarted_device.shutdown();
    let result = json!({"schema":1,"success":true,"elapsedMs":started.elapsed().as_millis(),"tlsSoak":tls_soak,"scope":"Two non-admin native Rust ApiClient/DocumentSession transports over verified TLS and WSS; Linux authority installation and offline backup/new-volume restore managed by Python; no GUI operation","cases":["own CA accepted and wrong hostname rejected","two non-admin editors concurrent edits converge and durable ACK","authenticated attachment upload and other-user download","outsider document and asset access denied","actual private PostgreSQL DSN connection and catalog","actual private workspace/PTy process/grant lifecycle","authority execution denied","viewer edit rejected before backup","restored account login and exact objects/revision/history","restored attachment bytes, plugin package and unknown payload","restored viewer and outsider ACL unchanged","new device has no workspace/connection/PTY/grants","owned PTY process stopped on device shutdown","fresh restored Rust sessions concurrent edit and storage ACK"],"driverSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("verify_selfhost.rs"))),"gui":"not exercised; no native pointer/IME/visual success claimed","secrets":"No token/password/DSN/path/process/grant IDs in public results"});
    private_json(&output.join("rust-client.json"), &result);
    signal("RESTORE_VERIFIED");
}
