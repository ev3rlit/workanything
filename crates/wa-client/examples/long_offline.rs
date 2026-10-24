//! Real elapsed offline verification; model transport timings are not UI timings.
#[allow(dead_code)]
mod support;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    net::TcpListener,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use support::{object, text, Server};
use wa_client::{ApiClient, Connection, DocumentSession};
use wa_core::Operation;

fn write_json(path: &Path, value: &Value) {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().unwrap()).unwrap();
    file.write_all(serde_json::to_string_pretty(value).unwrap().as_bytes())
        .unwrap();
    file.as_file().sync_all().unwrap();
    file.persist(path).unwrap();
}
fn wait(
    a: &mut DocumentSession,
    b: &mut DocumentSession,
    label: &str,
    condition: impl Fn(&DocumentSession, &DocumentSession) -> bool,
) {
    let start = Instant::now();
    loop {
        a.poll();
        b.poll();
        if condition(a, b) {
            return;
        }
        assert!(
            start.elapsed() < Duration::from_secs(40),
            "{label}: {:?} {:?}",
            a.status(),
            b.status()
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}
fn health(api: &ApiClient) {
    let start = Instant::now();
    while api.request("GET", "/api/health", None).is_err() {
        assert!(start.elapsed() < Duration::from_secs(20));
        std::thread::sleep(Duration::from_millis(100));
    }
}
fn transport_samples(a: &mut DocumentSession, b: &mut DocumentSession) -> Value {
    let mut samples = Vec::new();
    for i in 0..20 {
        let value = format!("{}|transport{i}", text(a));
        let start = Instant::now();
        a.edit_text("body", &value).unwrap();
        wait(a, b, "model transport measurement", |a, b| {
            text(b) == value && a.status().pending == 0
        });
        samples.push(start.elapsed().as_secs_f64() * 1000.);
    }
    samples.sort_by(f64::total_cmp);
    json!({"scope":"Rust DocumentSession local edit → other Rust DocumentSession applied; no egui frame/paint","samples":samples.len(),"p50Ms":samples[samples.len()/2],"p95Ms":samples[(samples.len()*95/100).min(samples.len()-1)],"network":"loopback, no injected delay","presentationAckSent":false})
}
fn run(directory: &Path, binary: PathBuf, seconds: u64) {
    let policy = std::process::Command::new(&binary)
        .arg("--data-dir")
        .arg(directory.join("server"))
        .args(["storage-policy", "--history-versions", "1"])
        .output()
        .unwrap();
    std::fs::write(directory.join("storage-policy.log"), &policy.stdout).unwrap();
    assert!(
        policy.status.success(),
        "isolated stopped authority storage policy: {}",
        String::from_utf8_lossy(&policy.stderr)
    );
    let bind = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .to_string();
    let mut server = Server::start(
        binary,
        directory.join("server"),
        bind.clone(),
        directory.join("server.log"),
    );
    let api = ApiClient::new(format!("http://{bind}")).unwrap();
    health(&api);
    let password = "isolated-soak-only-password-2026";
    let admin = api
        .register("검증 운영자", "soak-admin@example.test", password, None)
        .unwrap();
    let first = api
        .register("오프라인 참여자", "soak-a@example.test", password, None)
        .unwrap();
    let second = api
        .register("온라인 참여자", "soak-b@example.test", password, None)
        .unwrap();
    assert!(!first.user.server_admin && !second.user.server_admin);
    let owner = api.authenticated(admin);
    let project = owner
        .create_project("Rust long-offline verification")
        .unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    owner
        .set_member(&project, &first.user.email, "editor")
        .unwrap();
    owner
        .set_member(&project, &second.user.email, "editor")
        .unwrap();
    let canvas = owner
        .create_canvas(&project, "장시간 미전송 원문 복구")
        .unwrap()["canvas"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let first_api = api.authenticated(first);
    let second_api = api.authenticated(second);
    let profile_a = directory.join("profile-a");
    let profile_b = directory.join("profile-b");
    let mut a = DocumentSession::open(first_api.clone(), &canvas, &profile_a).unwrap();
    let mut b = DocumentSession::open(second_api, &canvas, &profile_b).unwrap();
    wait(&mut a, &mut b, "two real users", |a, b| {
        a.status().connection == Connection::Online && b.status().connection == Connection::Online
    });
    let mut parent = object();
    parent.id = "parent".into();
    parent.kind = "frame".into();
    parent.text.clear();
    let mut child = object();
    child.id = "child".into();
    child.parent_id = Some(parent.id.clone());
    child.text = "자식 기준".into();
    let mut replaced = object();
    replaced.id = "replace".into();
    replaced.text = "종류 기준".into();
    let mut deleted = object();
    deleted.id = "deleted".into();
    deleted.text = "삭제 기준".into();
    a.execute(vec![
        Operation::Create { object: parent },
        Operation::Create { object: child },
        Operation::Create {
            object: replaced.clone(),
        },
        Operation::Create { object: deleted },
        Operation::Create { object: object() },
    ])
    .unwrap();
    wait(&mut a, &mut b, "seed durable", |a, b| {
        a.status().pending == 0 && a.status().objects.len() == 5 && b.status().objects.len() == 5
    });
    let before_timing = transport_samples(&mut a, &mut b);
    a.set_online(false);
    let offline_start = Instant::now();
    a.edit_text("child", "기기 자식 편집🙂 전반").unwrap();
    a.edit_text("replace", "종류가 바뀌어도 보존할 원문🙂")
        .unwrap();
    a.edit_text("deleted", "삭제돼도 보존할 원문🙂").unwrap();
    a.edit_text("body", &format!("{}|offline-body🙂", text(&a)))
        .unwrap();
    replaced.kind = "sticky".into();
    replaced.text = "서버에서 명시적으로 종류 교체".into();
    b.execute(vec![
        Operation::Delete {
            id: "parent".into(),
        },
        Operation::Delete {
            id: "replace".into(),
        },
        Operation::Create { object: replaced },
        Operation::Delete {
            id: "deleted".into(),
        },
    ])
    .unwrap();
    let mut reopened = false;
    let mut last_tick = Instant::now() - Duration::from_secs(10);
    let mut tick = 0;
    while offline_start.elapsed() < Duration::from_secs(seconds) {
        a.poll();
        b.poll();
        assert_ne!(
            a.status().connection,
            Connection::Online,
            "offline process must never reconnect early"
        );
        if last_tick.elapsed() >= Duration::from_secs(5)
            && b.status().connection == Connection::Online
            && b.status().pending == 0
        {
            tick += 1;
            last_tick = Instant::now();
            b.edit_text("body", &format!("{}|remote{tick}", text(&b)))
                .unwrap();
            write_json(
                &directory.join("progress.json"),
                &json!({"state":"running","phase":"offline-soak","requestedOfflineSeconds":seconds,"actualOfflineSeconds":offline_start.elapsed().as_secs_f64(),"profileReopened":reopened,"remoteEdits":tick,"uiTimingMeasured":false}),
            );
        }
        if !reopened && offline_start.elapsed().as_secs_f64() >= seconds as f64 / 2. {
            a.flush().unwrap();
            drop(a);
            a = DocumentSession::open_offline(first_api.clone(), &canvas, &profile_a).unwrap();
            assert_eq!(a.status().connection, Connection::Offline);
            assert!(a
                .status()
                .objects
                .iter()
                .any(|object| object.id == "replace"
                    && object.text == "종류가 바뀌어도 보존할 원문🙂"));
            a.edit_text("child", "기기 자식 편집🙂 후반·프로필 재열기")
                .unwrap();
            server.restart();
            health(&api);
            reopened = true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let offline_seconds = offline_start.elapsed().as_secs_f64();
    assert!(reopened);
    let original = a.export_state();
    std::fs::write(directory.join("offline-original.ydoc"), &original).unwrap();
    let reconnect = Instant::now();
    a.set_online(true);
    wait(&mut a, &mut b, "long-offline convergence", |a, b| {
        a.status().connection == Connection::Online
            && b.status().connection == Connection::Online
            && a.status().pending == 0
            && b.status().pending == 0
            && serde_json::to_value(&a.status().objects).unwrap()
                == serde_json::to_value(&b.status().objects).unwrap()
    });
    let reconnect_ms = reconnect.elapsed().as_secs_f64() * 1000.;
    assert!(a
        .status()
        .objects
        .iter()
        .all(|object| !matches!(object.id.as_str(), "parent" | "deleted")));
    assert_eq!(
        a.status()
            .objects
            .iter()
            .find(|object| object.id == "replace")
            .unwrap()
            .kind,
        "sticky"
    );
    assert!(a
        .status()
        .objects
        .iter()
        .find(|object| object.id == "child")
        .unwrap()
        .text
        .contains("후반"));
    assert!(text(&a).contains("offline-body🙂") && text(&a).contains("remote"));
    let records = a.recovery_summaries().unwrap();
    assert!(!records.is_empty());
    let record = a.recovery_snapshot(&records[0].id).unwrap();
    assert_eq!(record.local_state, original);
    assert!(record
        .local_objects
        .iter()
        .any(|object| object.id == "deleted" && object.text == "삭제돼도 보존할 원문🙂"));
    assert!(record
        .local_objects
        .iter()
        .any(|object| object.id == "replace"
            && object.kind == "code"
            && object.text == "종류가 바뀌어도 보존할 원문🙂"));
    assert!(record
        .server_objects
        .iter()
        .all(|object| object.id != "deleted"));
    let history = owner
        .request("GET", &format!("/api/canvases/{canvas}/history"), None)
        .unwrap();
    assert!(history["history"].as_array().unwrap().len() <= 1);
    let after_timing = transport_samples(&mut a, &mut b);
    let mut recovered = record
        .local_objects
        .iter()
        .find(|object| object.id == "deleted")
        .unwrap()
        .clone();
    recovered.id = uuid::Uuid::new_v4().to_string();
    recovered.parent_id = None;
    let recovered_id = recovered.id.clone();
    a.import_objects(vec![recovered]).unwrap();
    wait(
        &mut a,
        &mut b,
        "explicit recovery creates a new id",
        |a, b| {
            a.status().pending == 0
                && b.status()
                    .objects
                    .iter()
                    .any(|object| object.id == recovered_id)
        },
    );
    assert!(a
        .status()
        .objects
        .iter()
        .all(|object| object.id != "deleted"));
    a.undo().unwrap();
    wait(&mut a, &mut b, "personal recovery undo", |a, b| {
        a.status().pending == 0
            && b.status()
                .objects
                .iter()
                .all(|object| object.id != recovered_id)
    });
    // The same live document has now retained a full hour of undo history.
    // Reproduce nested-map deletion after own undo before declaring the soak
    // durable; this used to panic in Yrs 0.24 state serialization with GC.
    write_json(
        &directory.join("progress.json"),
        &json!({"state":"running","phase":"nested-undo-deletion","actualOfflineSeconds":offline_seconds,"uiTimingMeasured":false}),
    );
    let mut nested = object();
    nested.id = "nested-map".into();
    nested.kind = "path".into();
    nested.data = json!({"design":{"path":{"points":{"a":{"id":"a","x":1,"y":2}}}}});
    a.execute(vec![Operation::Create { object: nested }])
        .unwrap();
    wait(&mut a, &mut b, "nested map baseline", |a, b| {
        a.status().pending == 0
            && b.status()
                .objects
                .iter()
                .any(|object| object.id == "nested-map")
    });
    let nested_data = |session: &DocumentSession| {
        session
            .status()
            .objects
            .iter()
            .find(|object| object.id == "nested-map")
            .unwrap()
            .data
            .clone()
    };
    let patch = |data| Operation::Patch {
        id: "nested-map".into(),
        changes: serde_json::Map::from_iter([("data".into(), data)]),
    };
    let mut data = nested_data(&a);
    data["design"]["path"]["points"]["a"]["x"] = json!(3);
    a.execute(vec![patch(data)]).unwrap();
    wait(&mut a, &mut b, "nested local edit", |a, b| {
        a.status().pending == 0 && nested_data(b)["design"]["path"]["points"]["a"]["x"] == 3
    });
    a.undo().unwrap();
    wait(&mut a, &mut b, "nested personal undo", |a, b| {
        a.status().pending == 0 && nested_data(b)["design"]["path"]["points"]["a"]["x"] == 1
    });
    a.set_online(false);
    a.poll();
    let mut data = nested_data(&a);
    data["design"]["path"]["points"]["a"]["x"] = json!(4);
    a.execute(vec![patch(data)]).unwrap();
    let mut data = nested_data(&b);
    data["design"]["path"]["points"]
        .as_object_mut()
        .unwrap()
        .remove("a");
    b.execute(vec![patch(data)]).unwrap();
    wait(&mut a, &mut b, "nested remote deletion", |_, b| {
        b.status().pending == 0
    });
    a.set_online(true);
    wait(&mut a, &mut b, "nested deletion serialization", |a, b| {
        a.status().pending == 0
            && nested_data(a)["design"]["path"]["points"]
                .get("a")
                .is_none()
            && nested_data(b)["design"]["path"]["points"]
                .get("a")
                .is_none()
    });
    a.flush().unwrap();
    wa_core::validate(&wa_core::load(&a.export_state()).unwrap()).unwrap();
    let final_objects = serde_json::to_value(&a.status().objects).unwrap();
    server.restart();
    health(&api);
    wait(&mut a, &mut b, "final durable restart", |a, b| {
        a.status().connection == Connection::Online
            && b.status().connection == Connection::Online
            && serde_json::to_value(&a.status().objects).unwrap() == final_objects
            && serde_json::to_value(&b.status().objects).unwrap() == final_objects
    });
    write_json(
        &directory.join("result.json"),
        &json!({"state":"passed","kind":"rust-client-real-offline-soak","requestedOfflineSeconds":seconds,"actualOfflineSeconds":offline_seconds,"oneHourConditionPassed":seconds>=3600&&offline_seconds>=3600.,"clock":"std::time::Instant elapsed while participant A transport disabled; includes mid-profile reopen and owned authority restart","profileReopenedAtHalf":true,"serverRestartedWhileOffline":true,"historyRetention":1,"remoteEdits":tick,"reconnectMilliseconds":reconnect_ms,"beforeTransport":before_timing,"afterTransport":after_timing,"recoveryRecords":records,"offlineOriginalSha256":format!("{:x}",Sha256::digest(original)),"passed":["two non-admin Rust participants","offline original fsync/cache reopen","history retention pruning","parent deleted without resurrection, offline child preserved","kind replacement and deletion preserve premerge original archive","separate server/local comparison","explicit new-id recovery and personal undo","nested peer map deletion after own undo stays serializable without resurrection","final server restart preserves durable document"],"limitations":["No egui or browser frames: these timings are Rust session transport/application only","No injected latency; no Windows physical device","Profiles and test authority data retained in this isolated run directory"]}),
    );
}
fn main() {
    let args: Vec<_> = std::env::args_os().collect();
    let binary = std::fs::canonicalize(args.get(1).expect("server binary")).unwrap();
    let directory = PathBuf::from(args.get(2).expect("new isolated run directory"));
    let seconds = args
        .get(3)
        .and_then(|value| value.to_str())
        .unwrap_or("3600")
        .parse::<u64>()
        .unwrap();
    assert!((2..=86400).contains(&seconds));
    std::fs::create_dir_all(&directory).unwrap();
    assert!(
        !directory.join("server").exists(),
        "never reuse a previous authority data directory"
    );
    let result = std::panic::catch_unwind(|| run(&directory, binary, seconds));
    if let Err(error) = result {
        write_json(
            &directory.join("result.json"),
            &json!({"state":"failed","reason":error.downcast_ref::<String>().cloned().or_else(||error.downcast_ref::<&str>().map(|value|value.to_string())).unwrap_or_else(||"panic".into()),"oneHourConditionPassed":false}),
        );
        std::process::exit(1);
    }
}
