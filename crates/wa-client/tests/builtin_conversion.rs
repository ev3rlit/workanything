//! Real common built-in kind conversion, independent of OS GUI assertions.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    net::TcpListener,
    path::PathBuf,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};
use wa_client::{ApiClient, Connection, DocumentSession};
use wa_core::{Object, Operation};

fn current(session: &DocumentSession, id: &str) -> Object {
    session
        .status()
        .objects
        .iter()
        .find(|object| object.id == id)
        .unwrap()
        .clone()
}
fn wait(
    a: &mut DocumentSession,
    b: &mut DocumentSession,
    label: &str,
    predicate: impl Fn(&DocumentSession, &DocumentSession) -> bool,
) {
    let start = Instant::now();
    loop {
        a.poll();
        b.poll();
        if predicate(a, b) {
            return;
        }
        assert!(
            start.elapsed() < Duration::from_secs(25),
            "{label}: A={:?}/{}/{} pending{} B={:?}/{}/{} pending{}",
            a.status().connection,
            a.status().role,
            a.status().error,
            a.status().pending,
            b.status().connection,
            b.status().role,
            b.status().error,
            b.status().pending
        );
        std::thread::sleep(Duration::from_millis(15));
    }
}
fn state(api: &ApiClient, canvas: &str) -> Vec<u8> {
    STANDARD
        .decode(api.canvas(canvas).unwrap()["state"].as_str().unwrap())
        .unwrap()
}
struct Owned(Child);
impl Drop for Owned {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
#[ignore = "fresh authority and two actual Rust WS participants; build wa-server first"]
fn real_builtin_kind_conversion_keeps_peer_review_through_personal_undo() {
    let started = Instant::now();
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap();
    let temporary = tempfile::tempdir().unwrap();
    let binary = temporary.path().join("wa-server");
    std::fs::copy(root.join("target/debug/wa-server"), &binary).unwrap();
    // Isolate this fixture from unrelated IPv4 ephemeral-port pressure on the
    // shared host; do not change global socket settings or existing services.
    let bind = TcpListener::bind("[::1]:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .to_string();
    let data = temporary.path().join("authority");
    let mut process = Command::new(&binary);
    for (key, _) in std::env::vars().filter(|(key, _)| key.starts_with("WA_")) {
        process.env_remove(key);
    }
    let mut server = Owned(
        process
            .args(["--bind", &bind, "--data-dir"])
            .arg(&data)
            .arg("--web-dir")
            .arg(temporary.path().join("no-web"))
            .env("WA_PUBLIC_SIGNUP", "true")
            .env("RUST_LOG", "error")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let api = ApiClient::new(format!("http://{bind}")).unwrap();
    let ready = Instant::now();
    let mut last_health_error = String::new();
    let mut transport_diagnostic = String::new();
    loop {
        assert!(server.0.try_wait().unwrap().is_none(), "own server exited");
        let owner = std::fs::read(data.join("owner.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
        let owned = owner.as_ref().is_some_and(|owner| {
            owner["pid"].as_u64() == Some(u64::from(server.0.id()))
                && owner["endpoint"].as_str().is_some_and(|endpoint| {
                    endpoint.trim_end_matches('/') == api.endpoint().trim_end_matches('/')
                })
        });
        if owned {
            match api.request("GET", "/api/health", None) {
                Ok(_) => break,
                Err(error) => last_health_error = error.to_string(),
            }
            if ready.elapsed() > Duration::from_secs(2) && transport_diagnostic.is_empty() {
                use std::io::{Read, Write};
                let tcp = (|| -> std::io::Result<String> {
                    let mut stream = std::net::TcpStream::connect_timeout(
                        &bind.parse().unwrap(),
                        Duration::from_secs(2),
                    )?;
                    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
                    stream.write_all(
                        b"GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
                    )?;
                    let mut buffer = [0; 128];
                    let length = stream.read(&mut buffer)?;
                    Ok(String::from_utf8_lossy(&buffer[..length])
                        .lines()
                        .next()
                        .unwrap_or("")
                        .into())
                })();
                let direct = reqwest::blocking::Client::builder()
                    .no_proxy()
                    .timeout(Duration::from_secs(2))
                    .build()
                    .unwrap()
                    .get(format!("http://{bind}/api/health"))
                    .send()
                    .map(|response| response.status().as_u16());
                transport_diagnostic =
                    format!("raw TCP public health={tcp:?}; no-proxy public health={direct:?}");
            }
        }
        assert!(
            ready.elapsed() < Duration::from_secs(20),
            "own authority readiness: descriptor={owner:?}; owned={owned}; expected pid={} endpoint={} health={last_health_error}; {transport_diagnostic}",
            server.0.id(),api.endpoint()
        );
        std::thread::sleep(Duration::from_millis(30));
    }
    let password = "builtin-fixture-only-password-2026";
    let owner = api.authenticated(
        api.register("운영자", "owner@builtin.invalid", password, None)
            .unwrap(),
    );
    let first = api
        .register("A", "a@builtin.invalid", password, None)
        .unwrap();
    let second = api
        .register("B", "b@builtin.invalid", password, None)
        .unwrap();
    assert!(!first.user.server_admin && !second.user.server_admin);
    let project = owner.create_project("builtin conversion").unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    for user in [&first.user, &second.user] {
        owner.set_member(&project, &user.email, "editor").unwrap();
    }
    let canvas = owner
        .create_canvas(&project, "same CRDT identities")
        .unwrap()["canvas"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let first_api = api.authenticated(first.clone());
    let second_api = api.authenticated(second.clone());
    let mut a =
        DocumentSession::open(first_api.clone(), &canvas, temporary.path().join("a")).unwrap();
    let mut b =
        DocumentSession::open(second_api.clone(), &canvas, temporary.path().join("b")).unwrap();
    wait(&mut a, &mut b, "two editors", |a, b| {
        a.status().connection == Connection::Online && b.status().connection == Connection::Online
    });
    let mut seeds = Vec::new();
    for (id, kind) in [
        ("script-root", "script"),
        ("instance-root", "instance"),
        ("shape-root", "shape"),
        ("definition", "component"),
    ] {
        seeds.push(serde_json::from_value::<Object>(json!({"id":id,"kind":kind,"title":id,"x":0,"y":0,"width":200,"height":120,"text":"한글🙂 source","data":{"opaque":{"namespace":"third-party","literal":"보존"}},"contentVersion":1})).unwrap());
    }
    seeds
        .iter_mut()
        .find(|object| object.id == "script-root")
        .unwrap()
        .data["script"] = json!({"namespace":"workanything.script.v1","inputs":{},"values":{}});
    seeds
        .iter_mut()
        .find(|object| object.id == "instance-root")
        .unwrap()
        .data["instance"] = json!({"sourceId":"definition","overrides":{}});
    a.execute(
        seeds
            .iter()
            .cloned()
            .map(|object| Operation::Create { object })
            .collect(),
    )
    .unwrap();
    wait(&mut a, &mut b, "canonical roots", |a, b| {
        a.status().pending == 0 && a.status().objects.len() == 4 && b.status().objects.len() == 4
    });
    let mut passed = Vec::new();
    for id in ["script-root", "instance-root", "shape-root"] {
        let before = current(&a, id);
        let before_ids = wa_core::review_type_ids(&state(&first_api, &canvas)).unwrap()[id].clone();
        let mut converted = before.clone();
        converted.kind = if id == "shape-root" {
            "component"
        } else {
            "frame"
        }
        .into();
        if id == "script-root" {
            converted.text.clear();
            let spec = converted
                .data
                .as_object_mut()
                .unwrap()
                .remove("script")
                .unwrap();
            converted.data["scriptArchive"] = json!({"namespace":"workanything.script-archive.v1","source":before.text,"spec":spec});
        } else if id == "instance-root" {
            converted.text.clear();
            converted.data.as_object_mut().unwrap().remove("instance");
            converted.data["instanceArchive"] =
                json!({"namespace":"workanything.instance-archive.v1","source":before});
        } else {
            converted.data["component"] = json!({"reusable":true});
        }
        let operations = wa_core::builtin_conversion(&before, &converted).unwrap();
        let request = a
            .execute_at_revision(operations, a.status().revision.clone())
            .unwrap();
        wait(&mut a, &mut b, "actual conversion ACK", |a, b| {
            a.command_result(&request).is_some()
                && current(a, id).kind == converted.kind
                && current(b, id).kind == converted.kind
        });
        assert_eq!(a.command_result(&request).unwrap()["ok"], true);
        assert_eq!(
            wa_core::review_type_ids(&state(&first_api, &canvas)).unwrap()[id],
            before_ids
        );
        let mut peer = current(&b, id);
        let comment_id = format!("peer-{id}");
        peer.data["review"]["comments"][&comment_id] = json!({"id":comment_id,"authorId":second.user.id,"authorName":second.user.name,"text":"변환 뒤 동료 의견","createdAt":"2026-10-22T00:00:00Z","anchor":{"kind":"object","sourceRef":id,"sourceTitle":id,"sourceRevision":b.status().revision},"status":"open"});
        b.execute(vec![Operation::Patch {
            id: id.into(),
            changes: serde_json::Map::from_iter([("data".into(), peer.data)]),
        }])
        .unwrap();
        wait(&mut a, &mut b, "peer review", |a, b| {
            b.status().pending == 0
                && current(a, id).data["review"]["comments"][&comment_id].is_object()
        });
        a.undo().unwrap();
        wait(
            &mut a,
            &mut b,
            "one personal undo preserves peer",
            |a, b| {
                a.status().pending == 0
                    && current(a, id).kind == before.kind
                    && current(b, id).kind == before.kind
            },
        );
        for session in [&a, &b] {
            let restored = current(session, id);
            assert_eq!(restored.text, before.text);
            assert_eq!(restored.data["opaque"], before.data["opaque"]);
            assert!(restored.data["review"]["comments"][&comment_id].is_object());
        }
        assert_eq!(
            wa_core::review_type_ids(&state(&first_api, &canvas)).unwrap()[id],
            before_ids
        );
        a.redo().unwrap();
        wait(
            &mut a,
            &mut b,
            "one personal redo preserves peer",
            |a, b| {
                a.status().pending == 0
                    && current(a, id).kind == converted.kind
                    && current(b, id).kind == converted.kind
            },
        );
        assert!(current(&a, id).data["review"]["comments"][&comment_id].is_object());
        assert_eq!(
            wa_core::review_type_ids(&state(&first_api, &canvas)).unwrap()[id],
            before_ids
        );
        passed.push(format!(
            "{id}: actual CAS, stable review IDs, peer comment, one undo/redo"
        ));
    }
    let before = first_api.canvas(&canvas).unwrap();
    let denied=first_api.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4(),"expectedRevision":before["revision"],"operations":[{"type":"patch","id":"shape-root","changes":{"kind":"plugin:unavailable.example"}}]})));
    assert!(denied.is_err());
    assert_eq!(
        first_api.canvas(&canvas).unwrap()["revision"],
        before["revision"]
    );
    owner
        .set_member(&project, &first.user.email, "viewer")
        .unwrap();
    wait(&mut a, &mut b, "viewer role", |a, _| {
        a.status().role == "viewer"
    });
    assert!(a
        .execute_at_revision(
            vec![Operation::Patch {
                id: "shape-root".into(),
                changes: serde_json::Map::from_iter([("kind".into(), json!("frame"))])
            }],
            a.status().revision.clone()
        )
        .is_err());
    passed.push("plugin relabeling and viewer mutation denied without document change".into());
    let report = json!({"status":"passed","scope":"fresh actual authority and two nonadmin Rust WS sessions; no OS GUI, no fabricated presented ACK","passed":passed,"elapsedSeconds":started.elapsed().as_secs_f64(),"serverSha256":format!("{:x}",Sha256::digest(std::fs::read(binary).unwrap())),"binarySha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"testSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("builtin_conversion.rs"))),"coreSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../../wa-core/src/lib.rs"))),"clientSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../src/session.rs"))),"lockSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../Cargo.lock")))});
    let mut report = report;
    report["transport"] =
        json!("IPv6 loopback; shared host IPv4 ephemeral-port exhaustion observed separately");
    if let Some(path) = std::env::var_os("WA_BUILTIN_EVIDENCE") {
        let path = PathBuf::from(path);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        assert!(!path.exists(), "preserve original evidence");
        std::fs::write(path, serde_json::to_vec_pretty(&report).unwrap()).unwrap();
    }
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
}
