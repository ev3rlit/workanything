//! Actual authority + two desktop execution processes. No GUI/physical-device claim.
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::blocking::Client;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    error::Error,
    io::{Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};
struct ContentFixture {
    base: String,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
}
impl ContentFixture {
    fn start() -> Self {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stopped = stop.clone();
        thread::spawn(move || {
            while !stopped.load(std::sync::atomic::Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_read_timeout(Some(Duration::from_millis(200)));
                        let mut bytes = [0; 8192];
                        let count = stream.read(&mut bytes).unwrap_or(0);
                        if count == 0 {
                            continue;
                        }
                        let text = String::from_utf8_lossy(&bytes[..count]);
                        let name = if text
                            .lines()
                            .next()
                            .is_some_and(|line| line.contains("id=Alice"))
                        {
                            "Alice"
                        } else if text
                            .lines()
                            .next()
                            .is_some_and(|line| line.contains("id=Bob"))
                        {
                            "Bob"
                        } else if text.contains("device=Alice") {
                            "Alice"
                        } else if text.contains("device=Bob") {
                            "Bob"
                        } else {
                            "unset"
                        };
                        let html = format!(
                            r#"<!doctype html><title>{name}</title><button style="position:absolute;left:20px;top:20px;width:120px;height:80px" onclick="document.title='clicked'">Click</button><input style="position:absolute;left:20px;top:130px;width:400px;height:40px" oninput="document.title=this.value"><script id="workanything-preview" type="application/json">{{"schemaVersion":1,"revision":"fixture-revision","fingerprint":"fixture-fingerprint"}}</script>"#
                        );
                        let response=format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nSet-Cookie: device={name}; SameSite=Lax; Path=/\r\nConnection: close\r\n\r\n{html}",html.len());
                        let _ = stream.write_all(response.as_bytes());
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10))
                    }
                    Err(_) => break,
                }
            }
        });
        Self { base, stop }
    }
}
impl Drop for ContentFixture {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Release);
    }
}
use wa_device::{DeviceConfig, DeviceService};
#[path = "support/crash_verify.rs"]
mod crash_verify;
#[path = "support/extension_verify.rs"]
mod extension_verify;
#[path = "support/import_verify.rs"]
mod import_verify;
#[path = "support/worker_verify.rs"]
mod worker_verify;
struct OwnedChild(Child);
impl Drop for OwnedChild {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn request(
    http: &Client,
    base: &str,
    token: &str,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Value {
    let mut call = http
        .request(
            reqwest::Method::from_bytes(method.as_bytes()).unwrap(),
            format!("{base}/api{path}"),
        )
        .bearer_auth(token);
    if let Some(body) = body {
        call = call.json(&body);
    }
    let response = call.send().unwrap();
    let status = response.status();
    let value: Value = response.json().unwrap();
    assert!(
        status.is_success(),
        "API status {status} code {}",
        value["code"]
    );
    value
}
fn eventually(mut action: impl FnMut() -> bool) {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(12) {
        if action() {
            return;
        }
        thread::sleep(Duration::from_millis(40));
    }
    panic!("integration deadline");
}
fn verify(binary: &Path) -> std::result::Result<Value, Box<dyn Error>> {
    let root = tempfile::tempdir()?;
    // Pin both executables before starting any process. Parallel workspace builds
    // may replace target/debug while this integration run is still active.
    let cli_name = if cfg!(windows) { "wa.exe" } else { "wa" };
    // The Linux runner supplies an immutable image on a read-only root. Its /tmp
    // deliberately disallows exec, so preserve that policy and use the pinned image.
    let fixed = if std::env::var("WA_TEST_FROZEN_BINARIES").as_deref() == Ok("1") {
        binary.to_owned()
    } else {
        let binaries = root.path().join("binaries");
        std::fs::create_dir(&binaries)?;
        std::fs::copy(
            binary,
            binaries.join(binary.file_name().ok_or("server binary name")?),
        )?;
        std::fs::copy(binary.with_file_name(cli_name), binaries.join(cli_name))?;
        binaries.join(binary.file_name().ok_or("server binary name")?)
    };
    let binary = fixed.as_path();
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    let address = listener.local_addr()?;
    drop(listener);
    let base = format!("http://{address}");
    let operator_root = root.path().join("operator-fixture");
    std::fs::create_dir(&operator_root)?;
    std::fs::write(operator_root.join("marker"), "OPERATOR-NOT-EXECUTED")?;
    let _authority = OwnedChild(
        Command::new(binary)
            .args(["--bind", &address.to_string(), "--data-dir"])
            .arg(root.path().join("authority"))
            .arg("--web-dir")
            .arg(root.path().join("empty-web"))
            .arg("--workspace-root")
            .arg(&operator_root)
            .env_remove("WA_WORKSPACE_ROOT")
            .env_remove("WA_PUBLIC_SIGNUP")
            .env_remove("WA_OIDC_ISSUER")
            .env("TOKIO_WORKER_THREADS", "2")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?,
    );
    let http = Client::builder().timeout(Duration::from_secs(5)).build()?;
    eventually(|| {
        http.get(format!("{base}/api/health"))
            .send()
            .is_ok_and(|r| r.status().is_success())
    });
    let manager = request(
        &http,
        &base,
        "",
        "POST",
        "/register",
        Some(
            json!({"email":"manager@fixture.test","name":"Manager","password":"fixture-password-123"}),
        ),
    );
    let a = request(
        &http,
        &base,
        "",
        "POST",
        "/register",
        Some(
            json!({"email":"alice@fixture.test","name":"Alice","password":"fixture-password-123"}),
        ),
    );
    let b = request(
        &http,
        &base,
        "",
        "POST",
        "/register",
        Some(json!({"email":"bob@fixture.test","name":"Bob","password":"fixture-password-123"})),
    );
    let manager_token = manager["token"].as_str().unwrap();
    let at = a["token"].as_str().unwrap();
    let bt = b["token"].as_str().unwrap();
    let aid = a["user"]["id"].as_str().unwrap();
    let bid = b["user"]["id"].as_str().unwrap();
    let project = request(
        &http,
        &base,
        manager_token,
        "POST",
        "/projects",
        Some(json!({"title":"Device V2"})),
    )["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    for (email, role) in [
        ("alice@fixture.test", "viewer"),
        ("bob@fixture.test", "editor"),
    ] {
        request(
            &http,
            &base,
            manager_token,
            "POST",
            &format!("/projects/{project}/members"),
            Some(json!({"email":email,"role":role})),
        );
    }
    let canvas = request(
        &http,
        &base,
        manager_token,
        "POST",
        &format!("/projects/{project}/canvases"),
        Some(json!({"title":"Shared"})),
    )["canvas"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let path = format!("/api/canvases/{canvas}/runtime");
    let mut cases = Vec::new();
    for token in [manager_token, at] {
        for (method, resource, body) in [
            ("GET", "/runtime".to_owned(), None),
            (
                "POST",
                format!("/canvases/{canvas}/runtime/workspaces"),
                Some(json!({"workspaceId":"must-not-run","path":"."})),
            ),
            (
                "POST",
                format!("/canvases/{canvas}/runtime/http"),
                Some(json!({"url":"http://127.0.0.1:1"})),
            ),
        ] {
            let mut call = http
                .request(
                    reqwest::Method::from_bytes(method.as_bytes())?,
                    format!("{base}/api{resource}"),
                )
                .bearer_auth(token);
            if let Some(body) = body {
                call = call.json(&body);
            }
            let response = call.send()?;
            assert_eq!(response.status().as_u16(), 400);
            let value: Value = response.json()?;
            assert_eq!(value["code"], "RUNTIME_DEVICE_REQUIRED");
        }
    }
    assert_eq!(
        std::fs::read_to_string(operator_root.join("marker"))?,
        "OPERATOR-NOT-EXECUTED"
    );
    cases.push(
        "ordinary-browser-and-server-admin-never-fall-back-to-enabled-operator-workspace-root",
    );
    let ar = root.path().join("alice");
    let br = root.path().join("bob");
    std::fs::create_dir_all(&ar)?;
    std::fs::create_dir_all(&br)?;
    std::fs::write(ar.join("marker.txt"), "ALICE-PRIVATE")?;
    std::fs::write(br.join("marker.txt"), "BOB-PRIVATE")?;
    eprintln!("Rust device fixture stage: start Alice service");
    let mut da = DeviceService::start(DeviceConfig {
        authority: base.clone(),
        token: at.into(),
        profile_dir: root.path().join("profile-a"),
        workspace_root: Some(ar.clone()),
        server_binary: binary.into(),
        label: "Alice device".into(),
    })?;
    eprintln!("Rust device fixture stage: start Bob service");
    let mut db = DeviceService::start(DeviceConfig {
        authority: base.clone(),
        token: bt.into(),
        profile_dir: root.path().join("profile-b"),
        workspace_root: Some(br.clone()),
        server_binary: binary.into(),
        label: "Bob device".into(),
    })?;
    assert_ne!(da.descriptor().device_id, db.descriptor().device_id);
    assert_eq!(da.descriptor().owner_id, aid);
    assert_eq!(db.descriptor().owner_id, bid);
    cases.push("separate-user-device-authority-binding");
    cases.push(crash_verify::verify(root.path(), binary, &base, at)?);
    for device in [&da, &db] {
        device.request(
            "POST",
            &format!("{path}/workspaces"),
            Some(&json!({"workspaceId":"same-logical-id","path":"."})),
        )?;
    }
    let filea = da.request(
        "GET",
        &format!("{path}/workspaces/same-logical-id/file?path=marker.txt"),
        None,
    )?;
    let fileb = db.request(
        "GET",
        &format!("{path}/workspaces/same-logical-id/file?path=marker.txt"),
        None,
    )?;
    assert_eq!(
        STANDARD.decode(filea["content"].as_str().unwrap())?,
        b"ALICE-PRIVATE"
    );
    assert_eq!(
        STANDARD.decode(fileb["content"].as_str().unwrap())?,
        b"BOB-PRIVATE"
    );
    cases.push("viewer-local-execution-and-same-logical-workspace-isolation");
    assert!(Command::new("python3").args(["-c","import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.executescript(\"CREATE TABLE items(id INTEGER,name TEXT,note TEXT); INSERT INTO items VALUES(1,'alpha',NULL),(2,'beta','한국어');\"); c.close()"]).arg(ar.join("sample.db")).status()?.success());
    da.request("POST",&format!("{path}/databases"),Some(&json!({"databaseId":"legacy-sqlite","workspaceId":"same-logical-id","path":"sample.db"})))?;
    let legacy = da.request(
        "GET",
        &format!("{path}/databases/legacy-sqlite/schema"),
        None,
    )?;
    assert!(legacy.to_string().contains("items"));
    let connection = da.request(
        "POST",
        &format!("{path}/connections"),
        Some(&json!({"engine":"sqlite","sqlitePath":ar.join("sample.db")})),
    )?;
    let connection = connection["connectionId"].as_str().unwrap();
    let catalog = da.request(
        "GET",
        &format!("{path}/connections/{connection}/catalog"),
        None,
    )?;
    assert!(catalog.to_string().contains("items"));
    let job = da.request(
        "POST",
        &format!("{path}/connections/{connection}/query"),
        Some(&json!({"sql":"SELECT id,name,note FROM items ORDER BY id"})),
    )?["jobId"]
        .as_str()
        .unwrap()
        .to_owned();
    eventually(|| {
        da.request("GET", &format!("{path}/db-jobs/{job}"), None)
            .is_ok_and(|v| {
                v["status"] == "completed"
                    && v["result"]["rows"][0][2].is_null()
                    && v["result"]["rows"][1][1] == "beta"
            })
    });
    let relay_catalog = format!(
        "/canvases/{canvas}/devices/{}/relay/runtime/connections/{connection}/catalog",
        da.descriptor().device_id
    );
    assert_eq!(
        http.get(format!("{base}/api{relay_catalog}"))
            .bearer_auth(bt)
            .send()?
            .status()
            .as_u16(),
        403
    );
    da.request(
        "POST",
        &format!("{path}/connections/{connection}/access"),
        Some(&json!({"userId":bid,"allow":true})),
    )?;
    request(&http, &base, bt, "GET", &relay_catalog, None);
    da.request(
        "POST",
        &format!("{path}/connections/{connection}/access"),
        Some(&json!({"userId":bid,"allow":false})),
    )?;
    assert_eq!(
        http.get(format!("{base}/api{relay_catalog}"))
            .bearer_auth(bt)
            .send()?
            .status()
            .as_u16(),
        403
    );
    let cancelled=da.request("POST",&format!("{path}/connections/{connection}/query"),Some(&json!({"sql":"WITH RECURSIVE count(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM count WHERE x<100000000) SELECT sum(x) FROM count","limits":{"timeoutMs":30000}})))?["jobId"].as_str().unwrap().to_owned();
    da.request("DELETE", &format!("{path}/db-jobs/{cancelled}"), None)?;
    eventually(|| {
        da.request("GET", &format!("{path}/db-jobs/{cancelled}"), None)
            .is_ok_and(|v| v["status"] == "cancelled")
    });
    da.request("DELETE", &format!("{path}/connections/{connection}"), None)?;
    cases.push("legacy-and-new-sqlite-device-api-real-query-null-cancel-share-revoke-disconnect");
    let doc = request(
        &http,
        &base,
        at,
        "GET",
        &format!("/canvases/{canvas}"),
        None,
    );
    let response=http.post(format!("{base}/api/canvases/{canvas}/commands")).bearer_auth(at).json(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"viewer-denied","expectedRevision":doc["revision"],"operations":[{"type":"create","object":{"id":"deny","kind":"text","title":"Denied","text":"","x":0,"y":0,"width":100,"height":50}}]})).send()?;
    assert_eq!(response.status().as_u16(), 403);
    cases.push("viewer-shared-document-write-still-denied");
    let terminal = da.request(
        "POST",
        &format!("{path}/terminals"),
        Some(&json!({"workspaceId":"same-logical-id","shell":"sh"})),
    )?["session"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let relay = format!(
        "/canvases/{canvas}/devices/{}/relay/runtime/terminals/{terminal}",
        da.descriptor().device_id
    );
    let denied = http
        .get(format!("{base}/api{relay}"))
        .bearer_auth(bt)
        .send()?;
    assert_eq!(denied.status().as_u16(), 403);
    let local_descriptor: Value = serde_json::from_slice(&std::fs::read(da.descriptor_path())?)?;
    assert_eq!(
        http.get(format!(
            "{}{path}/git/same-logical-id?view=status",
            da.descriptor().endpoint
        ))
        .bearer_auth(bt)
        .header("x-wa-device-key", local_descriptor["key"].as_str().unwrap())
        .send()?
        .status()
        .as_u16(),
        403
    );
    assert_eq!(
        http.get(format!(
            "{base}/api/canvases/{canvas}/devices/{}/relay/runtime/git/same-logical-id?view=status",
            da.descriptor().device_id
        ))
        .bearer_auth(bt)
        .send()?
        .status()
        .as_u16(),
        403
    );
    cases.push(
        "foreign-known-workspace-git-denied-even-with-local-capability-and-current-document-editor",
    );
    for (method, suffix, body) in [
        ("DELETE", "", json!({})),
        ("POST", "/resize", json!({"cols":80,"rows":20})),
        ("POST", "/input", json!({"text":"printf DENIED\\n"})),
    ] {
        let method = reqwest::Method::from_bytes(method.as_bytes())?;
        assert_eq!(
            http.request(method.clone(), format!("{base}/api{relay}{suffix}"))
                .bearer_auth(bt)
                .json(&body)
                .send()?
                .status()
                .as_u16(),
            403
        );
        assert_eq!(
            http.request(
                method,
                format!(
                    "{}{path}/terminals/{terminal}{suffix}",
                    da.descriptor().endpoint
                )
            )
            .bearer_auth(bt)
            .header("x-wa-device-key", local_descriptor["key"].as_str().unwrap())
            .json(&body)
            .send()?
            .status()
            .as_u16(),
            403
        );
    }
    cases.push("foreign-live-session-denied-without-grant");
    da.request(
        "POST",
        &format!("{path}/terminals/{terminal}/input"),
        Some(&json!({"text":"cat marker.txt\n"})),
    )?;
    eventually(|| {
        da.request("GET", &format!("{path}/terminals/{terminal}?after=0"), None)
            .is_ok_and(|v| {
                STANDARD
                    .decode(v["session"]["output"].as_str().unwrap_or(""))
                    .is_ok_and(|bytes| String::from_utf8_lossy(&bytes).contains("ALICE-PRIVATE"))
            })
    });
    cases.push("actual-pty-command-runs-on-owner-files");
    #[cfg(unix)]
    {
        eprintln!("Rust device fixture stage: owned PTY background process group cleanup");
        let mut sentinel = OwnedChild(Command::new("/bin/sleep").arg("120").spawn()?);
        let owned = da.request(
            "POST",
            &format!("{path}/terminals"),
            Some(&json!({"workspaceId":"same-logical-id","shell":"bash"})),
        )?["session"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        da.request("POST", &format!("{path}/terminals/{owned}/input"), Some(&json!({"text":"set +H\n(trap '' HUP; exec sleep 120) & printf 'WA_OWNED_PID=%s\\n' \"$!\"; wait\n"})))?;
        let mut background = 0;
        eventually(|| {
            let output = da
                .request("GET", &format!("{path}/terminals/{owned}?after=0"), None)
                .unwrap();
            let bytes = STANDARD
                .decode(output["session"]["output"].as_str().unwrap_or(""))
                .unwrap();
            background = String::from_utf8_lossy(&bytes)
                .split("WA_OWNED_PID=")
                .skip(1)
                .find_map(|part| part.split_whitespace().next()?.parse::<i32>().ok())
                .unwrap_or(0);
            background > 1
        });
        da.request("DELETE", &format!("{path}/terminals/{owned}"), None)?;
        eventually(|| {
            let state = Command::new("/bin/ps")
                .args(["-p", &background.to_string(), "-o", "stat="])
                .output()
                .unwrap();
            let state = String::from_utf8_lossy(&state.stdout);
            state.trim().is_empty() || state.trim().starts_with('Z')
        });
        assert!(sentinel.0.try_wait()?.is_none());
        cases.push("owned-pty-stop-kills-hup-ignoring-background-group-and-preserves-unrelated-server-session");
        eprintln!("Rust device fixture stage: owned PTY background process group closed");
    }
    da.request(
        "POST",
        &format!("{path}/terminals/{terminal}/resize"),
        Some(&json!({"cols":96,"rows":32})),
    )?;
    let resized = da.request("GET", &format!("{path}/terminals/{terminal}"), None)?;
    assert_eq!(resized["session"]["cols"], 96);
    assert_eq!(resized["session"]["rows"], 32);
    da.request(
        "POST",
        &format!("{path}/terminals/{terminal}/access"),
        Some(&json!({"userId":bid,"allow":true})),
    )?;
    request(&http, &base, bt, "GET", &relay, None);
    da.request(
        "POST",
        &format!("{path}/terminals/{terminal}/control"),
        Some(&json!({"userId":bid})),
    )?;
    request(
        &http,
        &base,
        bt,
        "POST",
        &format!("{relay}/input"),
        Some(json!({"text":"printf BOB-CONTROL\n"})),
    );
    cases.push("explicit-observation-and-single-input-controller-via-rust-relay");
    request(
        &http,
        &base,
        bt,
        "POST",
        &format!("{relay}/resize"),
        Some(json!({"cols":120,"rows":40})),
    );
    let resized = da.request("GET", &format!("{path}/terminals/{terminal}"), None)?;
    assert_eq!(resized["session"]["cols"], 120);
    assert_eq!(resized["session"]["rows"], 40);
    cases.push("actual-pty-resize-shared-controller-grid-size-propagates-on-poll");
    da.request(
        "POST",
        &format!("{path}/terminals/{terminal}/access"),
        Some(&json!({"userId":bid,"allow":false})),
    )?;
    assert_eq!(
        http.get(format!("{base}/api{relay}"))
            .bearer_auth(bt)
            .send()?
            .status()
            .as_u16(),
        403
    );
    cases.push("explicit-live-access-revocation");
    for (method, suffix, body) in [
        ("DELETE", "", json!({})),
        ("POST", "/resize", json!({"cols":80,"rows":20})),
        ("POST", "/input", json!({"text":"printf DENIED\\n"})),
    ] {
        let method = reqwest::Method::from_bytes(method.as_bytes())?;
        assert_eq!(
            http.request(method.clone(), format!("{base}/api{relay}{suffix}"))
                .bearer_auth(bt)
                .json(&body)
                .send()?
                .status()
                .as_u16(),
            403
        );
        assert_eq!(
            http.request(
                method,
                format!(
                    "{}{path}/terminals/{terminal}{suffix}",
                    da.descriptor().endpoint
                )
            )
            .bearer_auth(bt)
            .header("x-wa-device-key", local_descriptor["key"].as_str().unwrap())
            .json(&body)
            .send()?
            .status()
            .as_u16(),
            403
        );
    }
    assert_eq!(
        da.request("GET", &format!("{path}/terminals/{terminal}"), None)?["session"]["status"],
        "running"
    );
    cases.push("known-foreign-terminal-id-stop-input-resize-denied-before-grant-and-after-revoke-direct-and-relay");
    let probe = da.request(
        "POST",
        &format!("{path}/http"),
        Some(&json!({"url":format!("{base}/api/health"),"method":"GET"})),
    )?;
    assert_eq!(probe["status"], 200);
    cases.push("viewer-explicit-local-http-request");
    let created = request(
        &http,
        &base,
        manager_token,
        "POST",
        &format!("/canvases/{canvas}/commands"),
        Some(
            json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"code-source","expectedRevision":doc["revision"],"operations":[{"type":"create","object":{"id":"run-code","kind":"code","title":"Private run","text":"cat marker.txt","x":0,"y":0,"width":300,"height":200}},{"type":"create","object":{"id":"web-content","kind":"browser","title":"Browser","text":"","x":400,"y":0,"width":500,"height":400}},{"type":"create","object":{"id":"external-window","kind":"native-window","title":"Exact window","text":"","x":1000,"y":0,"width":500,"height":400}}]}),
        ),
    );
    let preview=da.request("POST",&format!("{path}/code/preview"),Some(&json!({"objectId":"run-code","language":"bash","workspaceId":"same-logical-id","expectedRevision":created["revision"],"timeoutMs":2000})))?;
    let run = preview["run"]["id"].as_str().unwrap();
    assert!(!ar.join("unexpected").exists());
    da.request("POST",&format!("{path}/code/{run}/start"),Some(&json!({"confirm":true,"expectedRevision":created["revision"],"digest":preview["run"]["digest"]})))?;
    eventually(|| {
        da.request("GET", &format!("{path}/code/{run}"), None)
            .is_ok_and(|v| {
                v["run"]["stdout"]
                    .as_str()
                    .unwrap_or("")
                    .contains("ALICE-PRIVATE")
            })
    });
    cases.push("reviewed-current-source-explicit-viewer-code-execution");
    assert!(da.request("POST",&format!("{path}/code/{run}/publish"),Some(&json!({"confirm":true,"expectedRevision":created["revision"],"idempotencyKey":"viewer-publish"}))).is_err());
    cases.push("private-results-cannot-bypass-document-publish-role");
    cases.extend(extension_verify::verify(
        [&da, &db],
        &ar,
        &http,
        (&base, manager_token),
        &canvas,
    )?);
    let (worker_fixture, worker_cases) =
        worker_verify::exercise(&http, &base, at, &db, &canvas, &da, &ar)?;
    cases.extend(worker_cases);
    let fixture = ContentFixture::start();
    let weba=da.request("POST",&format!("{path}/browsers"),Some(&json!({"objectId":"web-content","url":format!("{}/?id=Alice",fixture.base),"width":640,"height":480})))?;
    let webb=db.request("POST",&format!("{path}/browsers"),Some(&json!({"objectId":"web-content","url":format!("{}/?id=Bob",fixture.base),"width":640,"height":480})))?;
    let wa = weba["session"]["id"].as_str().unwrap();
    let wb = webb["session"]["id"].as_str().unwrap();
    assert_eq!(weba["session"]["title"], "Alice");
    assert_eq!(webb["session"]["title"], "Bob");
    for (device, id, title) in [(&da, wa, "Alice"), (&db, wb, "Bob")] {
        let state = device.request(
            "POST",
            &format!("{path}/browsers/{id}/actions"),
            Some(&json!({"type":"navigate","url":fixture.base})),
        )?;
        assert_eq!(state["state"]["title"], title);
    }
    cases.push("rust-browser-actual-chromium-private-profile-cookie-localhost-isolation");
    let browser_relay = format!(
        "/canvases/{canvas}/devices/{}/relay/runtime/browsers/{wa}/state",
        da.descriptor().device_id
    );
    assert_eq!(
        http.get(format!("{base}/api{browser_relay}"))
            .bearer_auth(bt)
            .send()?
            .status()
            .as_u16(),
        403
    );
    da.request(
        "POST",
        &format!("{path}/browsers/{wa}/actions"),
        Some(&json!({"type":"share","shared":true})),
    )?;
    request(&http, &base, bt, "GET", &browser_relay, None);
    da.request(
        "POST",
        &format!("{path}/browsers/{wa}/actions"),
        Some(&json!({"type":"control","userId":bid})),
    )?;
    let actions = browser_relay.replace("/state", "/actions");
    let clicked = request(
        &http,
        &base,
        bt,
        "POST",
        &actions,
        Some(json!({"type":"mouse","event":"click","x":60,"y":60})),
    );
    assert_eq!(clicked["state"]["title"], "clicked");
    cases.push("rust-browser-private-default-explicit-share-single-controller");
    let frame = da.client().binary(&format!("{path}/browsers/{wa}/frame"))?;
    assert_eq!(frame.1, "image/jpeg");
    assert!(frame.0.starts_with(&[0xff, 0xd8]));
    da.request(
        "POST",
        &format!("{path}/browsers/{wa}/actions"),
        Some(&json!({"type":"share","shared":false})),
    )?;
    assert_eq!(
        http.get(format!("{base}/api{browser_relay}"))
            .bearer_auth(bt)
            .send()?
            .status()
            .as_u16(),
        403
    );
    da.request(
        "POST",
        &format!("{path}/browsers/{wa}/actions"),
        Some(&json!({"type":"mouse","event":"click","x":60,"y":150})),
    )?;
    let typed = da.request(
        "POST",
        &format!("{path}/browsers/{wa}/actions"),
        Some(&json!({"type":"text","text":"한국어 입력"})),
    )?;
    assert_eq!(typed["state"]["title"], "한국어 입력");
    let pick = da.request(
        "POST",
        &format!("{path}/browsers/{wa}/actions"),
        Some(&json!({"type":"pick","x":60,"y":60})),
    )?;
    assert_eq!(pick["pick"]["tag"], "button");
    let capture = da.request(
        "POST",
        &format!("{path}/browsers/{wa}/actions"),
        Some(&json!({"type":"capture","element":true})),
    )?;
    assert!(STANDARD
        .decode(capture["capture"]["image"].as_str().unwrap())?
        .starts_with(b"\x89PNG"));
    cases.push("rust-browser-real-frame-korean-input-element-pick-png-and-revoke");
    // Isolation/share/revoke have been checked. Release the now-unused peer
    // engine before starting static import engines inside the bounded fixture.
    db.request("DELETE", &format!("{path}/browsers/{wb}"), None)?;
    cases.extend(import_verify::run(
        [&da, &db],
        [ar.as_path(), br.as_path()],
        &canvas,
        wa,
    )?);
    if let Some(file) = std::env::var_os("WA_TEST_NATIVE_WINDOW") {
        let mut registration: Value = serde_json::from_slice(&std::fs::read(file)?)?;
        registration["confirmation"] = json!("register-exact-window");
        registration["label"] = json!("Owned Linux fixture");
        let mut wrong = registration.clone();
        wrong["title"] = json!("not-the-selected-title");
        assert!(da
            .request(
                "POST",
                &format!("{path}/native-windows/registrations"),
                Some(&wrong)
            )
            .is_err());
        let registered = da.request(
            "POST",
            &format!("{path}/native-windows/registrations"),
            Some(&registration),
        )?;
        let native = da.request(
            "POST",
            &format!("{path}/native-windows"),
            Some(&json!({"objectId":"external-window","registrationId":registered["id"]})),
        )?;
        let id = native["session"]["id"].as_str().unwrap();
        let frame = da
            .client()
            .binary(&format!("{path}/native-windows/{id}/frame"))?;
        assert!(frame.0.starts_with(&[0xff, 0xd8]));
        assert_eq!(frame.1, "image/jpeg");
        let relay = format!(
            "/canvases/{canvas}/devices/{}/relay/runtime/native-windows/{id}/state",
            da.descriptor().device_id
        );
        assert_eq!(
            http.get(format!("{base}/api{relay}"))
                .bearer_auth(bt)
                .send()?
                .status()
                .as_u16(),
            403
        );
        da.request(
            "POST",
            &format!("{path}/native-windows/{id}/actions"),
            Some(&json!({"type":"share","shared":true})),
        )?;
        da.request(
            "POST",
            &format!("{path}/native-windows/{id}/actions"),
            Some(&json!({"type":"control","userId":bid})),
        )?;
        let actions = relay.replace("/state", "/actions");
        request(
            &http,
            &base,
            bt,
            "POST",
            &actions,
            Some(json!({"type":"click","x":60,"y":100})),
        );
        request(
            &http,
            &base,
            bt,
            "POST",
            &actions,
            Some(json!({"type":"text","text":"owner-peer"})),
        );
        if let Some(input) = std::env::var_os("WA_TEST_NATIVE_INPUT") {
            eventually(|| std::fs::read_to_string(&input).is_ok_and(|v| v == "owner-peer"));
        }
        da.request(
            "POST",
            &format!("{path}/native-windows/{id}/actions"),
            Some(&json!({"type":"share","shared":false})),
        )?;
        assert_eq!(
            http.get(format!("{base}/api{relay}"))
                .bearer_auth(bt)
                .send()?
                .status()
                .as_u16(),
            403
        );
        let capture = da.request(
            "POST",
            &format!("{path}/native-windows/{id}/actions"),
            Some(&json!({"type":"snapshot"})),
        )?;
        assert!(STANDARD
            .decode(capture["capture"]["image"].as_str().unwrap())?
            .starts_with(b"\x89PNG"));
        da.request("DELETE", &format!("{path}/native-windows/{id}"), None)?;
        cases.push("rust-native-x11-exact-registration-real-jpeg-png-input-share-control-revoke");
    }
    let clone = da.client();
    worker_fixture.start(&http, &base, at, &canvas, &da, "worker-device-logout")?;
    let old_descriptor = da.descriptor_path().to_owned();
    da.shutdown();
    worker_fixture.assert_stopped();
    cases.push("device-shutdown-kills-owned-cli-and-model-descendants");
    assert!(!old_descriptor.exists());
    assert!(clone.request("GET", "/api/runtime", None).is_err());
    cases.push("logout-shutdown-revokes-cloned-handles-and-descriptor");
    let bob_worker = worker_verify::slow_profile(&db, &canvas, &br)?;
    bob_worker.start(&http, &base, bt, &canvas, &db, "worker-membership-revoke")?;
    request(
        &http,
        &base,
        manager_token,
        "POST",
        &format!("/projects/{project}/members"),
        Some(json!({"email":"bob@fixture.test","role":"none"})),
    );
    assert!(db
        .request("GET", &format!("{path}/workspaces"), None)
        .is_err());
    thread::sleep(Duration::from_millis(1200));
    bob_worker.assert_stopped();
    cases.push("project-membership-revocation-kills-cli-and-model-descendants");
    cases.push("project-removal-revokes-personal-execution");
    db.shutdown();
    let doc = request(
        &http,
        &base,
        manager_token,
        "GET",
        &format!("/canvases/{canvas}"),
        None,
    );
    let text = serde_json::to_string(&doc)?;
    assert!(!text.contains("ALICE-PRIVATE"));
    assert!(!text.contains(ar.to_str().unwrap()));
    cases.push("device-path-and-private-results-absent-from-shared-document");
    Ok(
        json!({"schemaVersion":1,"status":"passed","platform":std::env::consts::OS,"verifierSha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe()?)?)),"verifierSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("verify_device.rs"))),"serverSha256":format!("{:x}",Sha256::digest(std::fs::read(binary)?)),"cliSha256":format!("{:x}",Sha256::digest(std::fs::read(binary.with_file_name(if cfg!(windows){"wa.exe"}else{"wa"}))?)),"deviceSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../src/lib.rs"))),"cases":cases,"limits":["Actual authority plus two Rust execution processes on one host; no two physical devices or egui GUI claim",if std::env::var_os("WA_TEST_NATIVE_WINDOW").is_some(){"Actual owned Linux X11 fixture verified; native egui UI and MySQL/PostgreSQL engine interaction are separate"}else{"Native-window Rust provider and MySQL/PostgreSQL engine validation are separate"},"No historical evidence reused"]}),
    )
}
fn main() {
    let args: Vec<_> = std::env::args().collect();
    if args.len() == 4 && args[1] == "--crash-owner" {
        if let Err(error) = crash_verify::child(Path::new(&args[2]), Path::new(&args[3])) {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    if args.len() != 3 {
        eprintln!("usage: verify SERVER_BINARY EVIDENCE_JSON");
        std::process::exit(2);
    }
    let result = std::panic::catch_unwind(|| verify(Path::new(&args[1])));
    let (success, value) = match result {
        Ok(Ok(value)) => (true, value),
        Ok(Err(error)) => (false, json!({"status":"failed","error":error.to_string()})),
        Err(_) => (
            false,
            json!({"status":"failed","error":"integration assertion failed; inspect stderr"}),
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
