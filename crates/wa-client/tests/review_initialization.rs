//! Explicit legacy preparation. GET never mutates the document.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    net::TcpListener,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use wa_client::{ApiClient, Connection, DocumentSession};
use wa_core::{Object, Operation};
use yrs::{Map, Out, Transact};
#[allow(dead_code)]
#[path = "../examples/support/mod.rs"]
mod support;

fn command(operations: Vec<Operation>, expected: Option<String>) -> wa_core::Command {
    wa_core::Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: uuid::Uuid::new_v4().to_string(),
        expected_revision: expected,
        operations,
    }
}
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
    test: impl Fn(&DocumentSession, &DocumentSession) -> bool,
) {
    let started = Instant::now();
    loop {
        a.poll();
        b.poll();
        if test(a, b) {
            return;
        }
        assert!(
            started.elapsed() < Duration::from_secs(30),
            "{label}: {:?} {:?}",
            a.status(),
            b.status()
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}
fn patch(object: Object) -> Operation {
    Operation::Patch {
        id: object.id,
        changes: serde_json::Map::from_iter([("data".into(), object.data)]),
    }
}

#[test]
#[ignore = "fresh authority, two actual Rust peers, existing Yjs v1, immutable audit/restart"]
fn real_legacy_review_initialization() {
    let started = Instant::now();
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap();
    let temp = tempfile::tempdir().unwrap();
    let binary = temp.path().join("wa-server");
    std::fs::copy(root.join("target/debug/wa-server"), &binary).unwrap();
    let data = temp.path().join("authority");
    let policy = Command::new(&binary)
        .arg("--data-dir")
        .arg(&data)
        .args(["storage-policy", "--history-versions", "1"])
        .output()
        .unwrap();
    assert!(
        policy.status.success(),
        "{}",
        String::from_utf8_lossy(&policy.stderr)
    );
    let bind = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .to_string();
    let mut server = support::Server::start(
        binary.clone(),
        data,
        bind.clone(),
        temp.path().join("server.log"),
    );
    let api = ApiClient::new(format!("http://{bind}")).unwrap();
    let health = Instant::now();
    while api.request("GET", "/api/health", None).is_err() {
        assert!(health.elapsed() < Duration::from_secs(15));
        std::thread::sleep(Duration::from_millis(20));
    }
    let password = "isolated-review-initialization-2026";
    let owner_auth = api
        .register("운영자", "admin@review-init.invalid", password, None)
        .unwrap();
    let first = api
        .register("첫 참여자", "a@review-init.invalid", password, None)
        .unwrap();
    let second = api
        .register("둘째 참여자", "b@review-init.invalid", password, None)
        .unwrap();
    let viewer = api
        .register("열람자", "viewer@review-init.invalid", password, None)
        .unwrap();
    let outsider = api
        .register("외부 사용자", "outside@review-init.invalid", password, None)
        .unwrap();
    assert!(!first.user.server_admin && !second.user.server_admin);
    let owner = api.authenticated(owner_auth);
    let first_api = api.authenticated(first.clone());
    let second_api = api.authenticated(second.clone());
    let viewer_api = api.authenticated(viewer.clone());
    let outside_api = api.authenticated(outsider);
    let project = owner
        .create_project("legacy review initialization")
        .unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    for (email, role) in [
        (&first.user.email, "editor"),
        (&second.user.email, "editor"),
        (&viewer.user.email, "viewer"),
    ] {
        owner.set_member(&project, email, role).unwrap();
    }
    let canvas = owner.create_canvas(&project, "구형 의견 준비").unwrap()["canvas"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut legacy = support::object();
    legacy.id = "legacy".into();
    legacy.kind = "text".into();
    legacy.data = json!({"foreign":{"namespace":"vendor.original.v1","literal":"보존"}});
    let mut foreign = legacy.clone();
    foreign.id = "foreign".into();
    foreign.data["review"] = Value::Null;
    let (seed, _, _) = wa_core::command(
        &[],
        &command(
            vec![
                Operation::Create { object: legacy },
                Operation::Create { object: foreign },
            ],
            None,
        ),
    )
    .unwrap();
    let doc = wa_core::load(&seed).unwrap();
    let objects = doc.get_or_insert_map("objects");
    {
        let mut tx = doc.transact_mut();
        let Out::YMap(item) = objects.get(&tx, "legacy").unwrap() else {
            panic!()
        };
        let Some(Out::YMap(data)) = item.get(&tx, "data") else {
            panic!()
        };
        data.remove(&mut tx, "review");
    }
    first_api.request("POST",&format!("/api/canvases/{canvas}/updates"),Some(&json!({"update":STANDARD.encode(wa_core::state(&doc)),"idempotencyKey":uuid::Uuid::new_v4().to_string()}))).unwrap();
    let before = first_api.canvas(&canvas).unwrap();
    for _ in 0..3 {
        let read = viewer_api.canvas(&canvas).unwrap();
        assert_eq!(read["revision"], before["revision"]);
        assert_eq!(read["state"], before["state"]);
    }
    assert!(before["objects"]
        .as_array()
        .unwrap()
        .iter()
        .find(|object| object["id"] == "legacy")
        .unwrap()["data"]
        .get("review")
        .is_none());
    let mut a = DocumentSession::open(first_api.clone(), &canvas, temp.path().join("A")).unwrap();
    let mut b = DocumentSession::open(second_api.clone(), &canvas, temp.path().join("B")).unwrap();
    wait(&mut a, &mut b, "legacy peers", |a, b| {
        a.status().connection == Connection::Online && b.status().connection == Connection::Online
    });
    a.set_online(false);
    a.poll();
    let mut styled = current(&a, "legacy");
    styled.data["style"] = json!({"color":"blue"});
    a.execute(vec![patch(styled)]).unwrap();
    assert!(current(&a, "legacy").data.get("review").is_none());
    let local_before = a.export_state();
    let pending_before = a.status().pending;
    let a_comment = json!({"id":"a-comment","authorId":first.user.id,"authorName":first.user.name,"createdAt":"2026-10-22T00:00:00Z","text":"오프라인 첫 의견 원문"});
    let mut intent = current(&a, "legacy");
    intent.data["review"] = json!({"namespace":wa_core::REVIEW_NAMESPACE,"comments":{"a-comment":a_comment},"votes":{}});
    assert!(a
        .execute(vec![patch(intent)])
        .unwrap_err()
        .to_string()
        .contains("명시적으로"));
    assert_eq!(a.export_state(), local_before);
    assert_eq!(a.status().pending, pending_before);
    let records = a.recovery_summaries().unwrap();
    let saved = a.recovery_snapshot(&records[0].id).unwrap();
    assert_eq!(
        saved
            .local_objects
            .iter()
            .find(|object| object.id == "legacy")
            .unwrap()
            .data["review"]["comments"]["a-comment"]["text"],
        "오프라인 첫 의견 원문"
    );
    a.set_online(true);
    wait(
        &mut a,
        &mut b,
        "ordinary legacy style still works",
        |a, b| a.status().pending == 0 && current(b, "legacy").data["style"]["color"] == "blue",
    );
    assert!(current(&a, "legacy").data.get("review").is_none());
    let source = first_api.canvas(&canvas).unwrap();
    let source_bytes = STANDARD.decode(source["state"].as_str().unwrap()).unwrap();
    assert!(viewer_api
        .command(
            &canvas,
            &command(
                vec![Operation::InitializeReview {
                    id: "legacy".into()
                }],
                Some(source["revision"].as_str().unwrap().into())
            )
        )
        .is_err());
    assert_eq!(
        first_api.canvas(&canvas).unwrap()["revision"],
        source["revision"]
    );
    let request = a
        .execute_at_revision(
            vec![Operation::InitializeReview {
                id: "legacy".into(),
            }],
            a.status().revision.clone(),
        )
        .unwrap();
    wait(&mut a, &mut b, "explicit initialization ACK", |a, b| {
        a.command_result(&request)
            .is_some_and(|result| result["ok"] == true)
            && a.status().pending == 0
            && wa_core::official_review(&current(b, "legacy").data).is_some()
    });
    let audit_path = format!("/api/canvases/{canvas}/review-initializations");
    let audits = first_api.request("GET", &audit_path, None).unwrap();
    assert_eq!(audits["records"].as_array().unwrap().len(), 1);
    let receipt = &audits["records"][0];
    assert_eq!(receipt["requestedBy"], first.user.id);
    assert_eq!(receipt["sourceRevision"], source["revision"]);
    let receipt_id = receipt["id"].as_str().unwrap();
    let original_path = format!("{audit_path}/{receipt_id}");
    let original = first_api.request("GET", &original_path, None).unwrap();
    assert_eq!(
        STANDARD
            .decode(original["state"].as_str().unwrap())
            .unwrap(),
        source_bytes
    );
    assert_eq!(
        original["sourceSha256"],
        format!("{:x}", Sha256::digest(&source_bytes))
    );
    assert!(outside_api.request("GET", &audit_path, None).is_err());
    assert!(outside_api.request("GET", &original_path, None).is_err());
    let prepared = wa_core::review_type_ids(&a.export_state()).unwrap();
    let mut comment = current(&a, "legacy");
    comment.data["review"]["comments"]["a-comment"] = a_comment;
    a.execute(vec![patch(comment)]).unwrap();
    wait(&mut a, &mut b, "first A comment", |a, b| {
        a.status().pending == 0
            && current(b, "legacy").data["review"]["comments"]
                .get("a-comment")
                .is_some()
    });
    let mut comment = current(&b, "legacy");
    comment.data["review"]["comments"]["b-comment"] = json!({"id":"b-comment","authorId":second.user.id,"authorName":second.user.name,"createdAt":"2026-10-22T00:00:01Z","text":"동료 의견 보존"});
    b.execute(vec![patch(comment)]).unwrap();
    wait(&mut a, &mut b, "peer B comment", |a, b| {
        b.status().pending == 0
            && current(a, "legacy").data["review"]["comments"]
                .get("b-comment")
                .is_some()
    });
    a.undo().unwrap();
    wait(&mut a, &mut b, "own comment undo", |a, b| {
        a.status().pending == 0
            && current(b, "legacy").data["review"]["comments"]
                .get("a-comment")
                .is_none()
            && current(a, "legacy").data["review"]["comments"]
                .get("b-comment")
                .is_some()
    });
    a.undo().unwrap();
    wait(
        &mut a,
        &mut b,
        "initialization excluded from personal undo",
        |a, b| {
            a.status().pending == 0
                && current(b, "legacy").data.get("style").is_none()
                && current(a, "legacy").data["review"]["comments"]
                    .get("b-comment")
                    .is_some()
        },
    );
    assert_eq!(
        wa_core::review_type_ids(&a.export_state()).unwrap(),
        prepared
    );
    let old_yjs = r#"const fs=require('node:fs'),Y=require('yjs');const input=JSON.parse(fs.readFileSync(0,'utf8'));const doc=new Y.Doc();Y.applyUpdate(doc,Buffer.from(input.state,'base64'));const vector=Y.encodeStateVector(doc);const item=doc.getMap('objects').get('legacy'),data=item.get('data'),review=data.get('review');if(!(review instanceof Y.Map)||!(review.get('comments') instanceof Y.Map))throw Error('existing Yjs shared type mismatch');if(input.replace){const copy=value=>value&&typeof value==='object'&&!Array.isArray(value)?new Y.Map(Object.entries(value).map(([key,value])=>[key,copy(value)])):value;data.set('review',copy(review.toJSON()));}else{item.get('text').insert(0,'Yjs🙂 ');}console.log(JSON.stringify({update:Buffer.from(Y.encodeStateAsUpdate(doc,vector)).toString('base64'),version:require('yjs/package.json').version}));"#;
    let node = |state: &str, replace: bool| {
        let mut child = Command::new("node")
            .args(["-e", old_yjs])
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(
                json!({"state":state,"replace":replace})
                    .to_string()
                    .as_bytes(),
            )
            .unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice::<Value>(&output.stdout).unwrap()
    };
    let peer = node(&STANDARD.encode(a.export_state()), false);
    first_api
        .request(
            "POST",
            &format!("/api/canvases/{canvas}/updates"),
            Some(
                &json!({"update":peer["update"],"idempotencyKey":uuid::Uuid::new_v4().to_string()}),
            ),
        )
        .unwrap();
    wait(&mut a, &mut b, "existing Yjs v1 peer", |a, b| {
        current(a, "legacy").text.starts_with("Yjs🙂 ")
            && current(b, "legacy").text.starts_with("Yjs🙂 ")
    });
    assert_eq!(
        wa_core::review_type_ids(&a.export_state()).unwrap(),
        prepared
    );
    let revision = first_api.canvas(&canvas).unwrap()["revision"].clone();
    let replacement = node(&STANDARD.encode(a.export_state()), true);
    assert!(first_api.request("POST",&format!("/api/canvases/{canvas}/updates"),Some(&json!({"update":replacement["update"],"idempotencyKey":uuid::Uuid::new_v4().to_string()}))).unwrap_err().to_string().contains("REVIEW_MAP_REPLACEMENT"));
    assert_eq!(first_api.canvas(&canvas).unwrap()["revision"], revision);
    assert!(first_api
        .command(
            &canvas,
            &command(
                vec![Operation::InitializeReview {
                    id: "foreign".into()
                }],
                Some(a.status().revision.clone())
            )
        )
        .is_err());
    assert_eq!(current(&a, "foreign").data["review"], Value::Null);
    let history = first_api
        .request("GET", &format!("/api/canvases/{canvas}/history"), None)
        .unwrap();
    assert!(history["history"].as_array().unwrap().len() <= 1);
    server.restart();
    let start = Instant::now();
    while api.request("GET", "/api/health", None).is_err() {
        assert!(start.elapsed() < Duration::from_secs(15));
        std::thread::sleep(Duration::from_millis(20));
    }
    wait(&mut a, &mut b, "restart", |a, b| {
        a.status().connection == Connection::Online
            && b.status().connection == Connection::Online
            && current(a, "legacy").data["review"]["comments"]
                .get("b-comment")
                .is_some()
    });
    assert_eq!(
        first_api.request("GET", &original_path, None).unwrap()["state"],
        original["state"]
    );
    assert_eq!(
        first_api.request("GET", &audit_path, None).unwrap()["records"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    if let Ok(path) = std::env::var("WA_REVIEW_INIT_EVIDENCE") {
        let path = std::path::PathBuf::from(path);
        let path = if path.is_absolute() {
            path
        } else {
            root.join(path)
        };
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap()
        }
        std::fs::write(path,serde_json::to_vec_pretty(&json!({"status":"passed","cases":12,"elapsedSeconds":started.elapsed().as_secs_f64(),"serverSha256":format!("{:x}",Sha256::digest(std::fs::read(binary).unwrap())),"binarySha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"testSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("review_initialization.rs"))),"coreSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../../wa-core/src/lib.rs"))),"clientSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../src/session.rs"))),"storeSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../../wa-server/src/store.rs"))),"lockSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../Cargo.lock"))),"oldYjsVersion":peer["version"],"sourceSha256":original["sourceSha256"],"passed":["legacy GET is read only","ordinary offline legacy data Patch keeps missing namespace","offline first comment rejected with private original intent archive","explicit editor CAS default initialization and actual ACK","viewer cannot initialize","original revision/SHA exact bytes and requester audit through authenticated GET","outside membership cannot list/read audit","first A/B comments converge and own undo preserves peer","second undo reverts style; initialization is not owned by requester undo","old Yjs v1 text update retains common map IDs","same-JSON review map replacement rejected and null/foreign preserved","history retention1 and server restart retain immutable original/audit"],"scope":"real Rust peers and existing Yjs protocol, fresh isolated authority; no OS GUI input claim"})).unwrap()).unwrap();
    }
}
