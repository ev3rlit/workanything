//! Isolated real-server verification. Does not touch an existing server or data.
//! Run through `task verify:rust-client` after building the Rust server.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use wa_client::{ApiClient, Connection, DocumentSession};
use wa_core::Operation;

mod support;
use support::{object, text, wait, Server};
fn main() {
    let verification_started = Instant::now();
    let binary = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("target/debug/wa-server"));
    let binary = std::fs::canonicalize(binary).unwrap();
    let artifact = std::env::var_os("WA_CLIENT_EVIDENCE").map(PathBuf::from);
    let temporary = tempfile::tempdir().unwrap();
    let bind = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .to_string();
    let mut server = Server::start(
        binary,
        temporary.path().join("server"),
        bind.clone(),
        temporary.path().join("server.log"),
    );
    let api = ApiClient::new(format!("http://{bind}")).unwrap();
    let started = Instant::now();
    while api.request("GET", "/api/health", None).is_err() {
        assert!(
            started.elapsed() < Duration::from_secs(15),
            "server readiness"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
    let password = "temporary-integration-password-2026";
    let admin = api
        .register("프로젝트 관리자", "admin@example.test", password, None)
        .unwrap();
    let first = api
        .register("Rust 참여자 1", "first@example.test", password, None)
        .unwrap();
    let second = api
        .register("Rust 참여자 2", "second@example.test", password, None)
        .unwrap();
    assert!(!first.user.server_admin && !second.user.server_admin);
    let owner = api.authenticated(admin);
    let project = owner.create_project("Rust 협업 검증").unwrap()["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    owner
        .set_member(&project, &first.user.email, "editor")
        .unwrap();
    owner
        .set_member(&project, &second.user.email, "editor")
        .unwrap();
    let canvas = owner.create_canvas(&project, "Yrs/Yjs 왕복").unwrap()["canvas"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let first_api = api.authenticated(first.clone());
    let second_api = api.authenticated(second.clone());
    let first_cache = temporary.path().join("first-profile");
    let second_cache = temporary.path().join("second-profile");
    let mut a = DocumentSession::open(first_api.clone(), &canvas, &first_cache).unwrap();
    let mut b = DocumentSession::open(second_api.clone(), &canvas, &second_cache).unwrap();
    let mut passed = Vec::new();
    wait(&mut a, &mut b, "two editors connect", |a, b| {
        a.status().connection == Connection::Online && b.status().connection == Connection::Online
    });
    assert_eq!(a.status().role, "editor");
    assert_eq!(b.status().role, "editor");
    passed.push("두 비관리자 사용자 인증과 동일 문서 연결");
    a.execute(vec![Operation::Create { object: object() }])
        .unwrap();
    wait(&mut a, &mut b, "create ACK", |a, b| {
        text(a) == "시작🙂끝" && text(b) == "시작🙂끝" && a.status().pending == 0
    });
    assert!(a.status().storage.is_some());
    passed.push("공통 wa-core 생성·Yrs v1·서버 저장 ACK");
    let png=base64::Engine::decode(&base64::engine::general_purpose::STANDARD,"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO9sAAAAASUVORK5CYII=").unwrap();
    let asset = first_api
        .upload_bytes(&project, "한글-이미지", "image/png", png.clone())
        .unwrap();
    let asset_id = asset["asset"]["id"].as_str().unwrap();
    let (downloaded, mime) = second_api
        .bytes(&format!("/api/assets/{asset_id}"), 1024)
        .unwrap();
    assert_eq!(downloaded, png);
    assert!(mime.starts_with("image/png"));
    let image_path = temporary.path().join("파일.PNG");
    std::fs::write(&image_path, &png).unwrap();
    let asset = first_api.upload_asset(&project, &image_path).unwrap();
    assert_eq!(asset["asset"]["mime"], "image/png");
    assert!(second_api
        .bytes(&format!("/api/assets/{asset_id}"), 1)
        .is_err());
    passed.push("명시 MIME bytes·확장자 MIME 파일 업로드·다른 참여자 인증 다운로드·실제 byte한도");
    let history_path = format!("/api/canvases/{canvas}/history");
    let before_history = first_api.request("GET", &history_path, None).unwrap()["history"]
        .as_array()
        .unwrap()
        .len();
    let imported: Vec<_> = (0..1001)
        .map(|i| {
            let mut item = object();
            item.id = format!("import-{i}");
            item.text.clear();
            item
        })
        .collect();
    a.import_objects(imported).unwrap();
    assert_eq!(a.status().pending, 1);
    wait(&mut a, &mut b, "large import one server commit", |a, b| {
        a.status().pending == 0
            && a.status().objects.len() == 1002
            && b.status().objects.len() == 1002
    });
    let after_history = first_api.request("GET", &history_path, None).unwrap()["history"]
        .as_array()
        .unwrap()
        .len();
    assert_eq!(after_history, before_history + 1);
    a.undo().unwrap();
    wait(&mut a, &mut b, "large import personal undo", |a, b| {
        a.status().pending == 0 && a.status().objects.len() == 1 && b.status().objects.len() == 1
    });
    passed.push("1001개 가져오기·단일 LOCAL undo·단일 서버 저장 revision·두 참여자 수렴");
    let expected = a.status().revision.clone();
    let operation = Operation::Patch {
        id: "body".into(),
        changes: serde_json::Map::from_iter([("title".into(), json!("승인한 CAS 명령"))]),
    };
    let request = a
        .execute_at_revision(vec![operation.clone()], &expected)
        .unwrap();
    assert_eq!(
        a.status()
            .objects
            .iter()
            .find(|o| o.id == "body")
            .unwrap()
            .title,
        object().title
    );
    wait(&mut a, &mut b, "atomic WS command ACK", |a, b| {
        a.command_result(&request).is_some_and(|v| v["ok"] == true)
            && a.status().pending == 0
            && b.status()
                .objects
                .iter()
                .any(|o| o.id == "body" && o.title == "승인한 CAS 명령")
    });
    let replay = first_api
        .command(
            &canvas,
            &wa_core::Command {
                protocol_version: 1,
                schema_version: 1,
                idempotency_key: request.clone(),
                expected_revision: Some(expected),
                operations: vec![operation],
            },
        )
        .unwrap();
    assert_eq!(replay["replayed"], true);
    a.undo().unwrap();
    wait(&mut a, &mut b, "atomic command private undo", |a, b| {
        a.status().pending == 0
            && a.status()
                .objects
                .iter()
                .any(|o| o.id == "body" && o.title == object().title)
            && b.status()
                .objects
                .iter()
                .any(|o| o.id == "body" && o.title == object().title)
    });
    passed.push(
        "실제 WS 공통 명령·원자 expectedRevision·ACK 전 적용·개인 undo·기존 HTTP idempotency 재생",
    );
    let expected = a.status().revision.clone();
    owner
        .command(
            &canvas,
            &wa_core::Command {
                protocol_version: 1,
                schema_version: 1,
                idempotency_key: uuid::Uuid::new_v4().to_string(),
                expected_revision: Some(expected.clone()),
                operations: vec![Operation::Patch {
                    id: "body".into(),
                    changes: serde_json::Map::from_iter([("color".into(), json!("#00aa00"))]),
                }],
            },
        )
        .unwrap();
    // The native session has not polled the owner's change. Its local check
    // passes, so only the server's atomic CAS can reject this stale intent.
    let conflict = a
        .execute_at_revision(
            vec![Operation::Patch {
                id: "body".into(),
                changes: serde_json::Map::from_iter([("title".into(), json!("게시되면 안 됨"))]),
            }],
            &expected,
        )
        .unwrap();
    wait(&mut a, &mut b, "atomic server revision conflict", |a, _| {
        a.command_result(&conflict)
            .is_some_and(|v| v["ok"] == false && v["code"] == "REVISION_CONFLICT")
            && a.status().pending == 0
    });
    assert!(a
        .status()
        .objects
        .iter()
        .all(|o| o.title != "게시되면 안 됨"));
    passed.push("로컬 검사를 통과한 stale 명령을 서버 CAS에서 거부·미승인 문서변경 없음");
    a.execute(vec![Operation::TextInsert {
        id: "body".into(),
        index: 0,
        text: "A".into(),
    }])
    .unwrap();
    b.execute(vec![Operation::TextInsert {
        id: "body".into(),
        index: 0,
        text: "B".into(),
    }])
    .unwrap();
    wait(&mut a, &mut b, "concurrent convergence", |a, b| {
        text(a) == text(b)
            && text(a).contains('A')
            && text(a).contains('B')
            && a.status().pending == 0
            && b.status().pending == 0
    });
    a.undo().unwrap();
    wait(&mut a, &mut b, "private undo", |a, b| {
        text(a) == text(b)
            && !text(a).contains('A')
            && text(a).contains('B')
            && a.status().pending == 0
    });
    passed.push("동시 부분 본문 변경·UTF16·수렴·개인 undo");
    a.presence(json!({"cursor":{"x":4,"y":5},"selection":["body"],"editing":"body"}));
    wait(&mut a, &mut b, "presence", |_, b| {
        b.status()
            .peers
            .iter()
            .any(|p| p["userId"] == first.user.id && p["selection"][0] == "body")
    });
    passed.push("presence·선택·렌더 후 appliedRevision 회신");
    a.text_selection("body", 1, 3).unwrap();
    wait(&mut a, &mut b, "native relative selection", |_, b| {
        b.remote_text_selections("body").iter().any(|selection| {
            selection.user_id == first.user.id && selection.anchor == 1 && selection.head == 3
        })
    });
    b.execute(vec![Operation::TextInsert {
        id: "body".into(),
        index: 0,
        text: "커서".into(),
    }])
    .unwrap();
    wait(
        &mut a,
        &mut b,
        "relative selection tracks remote insert",
        |a, b| {
            text(a) == text(b)
                && b.remote_text_selections("body").iter().any(|selection| {
                    selection.user_id == first.user.id
                        && selection.anchor == 3
                        && selection.head == 5
                })
        },
    );
    passed.push("Y-protocol awareness·상대 커서/선택·동시 삽입 후 위치 추적");
    let end = text(&a).encode_utf16().count() as u32;
    a.text_selection("body", end, end).unwrap();
    wait(&mut a, &mut b, "native end selection", |_, b| {
        b.remote_text_selections("body").iter().any(|selection| {
            selection.user_id == first.user.id && selection.anchor == end && selection.head == end
        })
    });
    let mut empty = object();
    empty.id = "empty".into();
    empty.text.clear();
    a.execute(vec![Operation::Create { object: empty }])
        .unwrap();
    wait(&mut a, &mut b, "empty object", |a, b| {
        a.status().pending == 0 && b.status().objects.iter().any(|o| o.id == "empty")
    });
    a.text_selection("empty", 0, 0).unwrap();
    wait(&mut a, &mut b, "native empty selection", |_, b| {
        b.remote_text_selections("empty").iter().any(|selection| {
            selection.user_id == first.user.id && selection.anchor == 0 && selection.head == 0
        })
    });
    passed.push("빈본문 첫 선택·UTF16 끝 선택의 실제 두 Rust 참여자 반영");
    a.set_online(false);
    // Drain the close transition before modifying the profile.
    std::thread::sleep(Duration::from_millis(100));
    a.poll();
    a.edit_text("body", &format!("{}오프라인🙂", text(&a)))
        .unwrap();
    assert!(a.status().local_stored && a.status().pending > 0);
    drop(a);
    let mut a = DocumentSession::open(first_api.clone(), &canvas, &first_cache).unwrap();
    assert!(text(&a).contains("오프라인🙂"));
    wait(&mut a, &mut b, "restart offline recovery", |a, b| {
        text(a) == text(b) && text(a).contains("오프라인🙂") && a.status().pending == 0
    });
    passed.push("private 기기 저장·앱 재생성·오프라인 차등 복구");
    owner
        .set_member(&project, &second.user.email, "viewer")
        .unwrap();
    wait(&mut a, &mut b, "viewer transition", |_, b| {
        b.status().role == "viewer"
    });
    assert!(b.edit_text("body", "거부").is_err());
    owner
        .set_member(&project, &second.user.email, "none")
        .unwrap();
    wait(&mut a, &mut b, "access revoked", |_, b| {
        b.status().connection == Connection::Denied
    });
    passed.push("editor→viewer 편집 차단·프로젝트 회수와 WS 거부");
    owner
        .set_member(&project, &second.user.email, "editor")
        .unwrap();
    b.retry();
    wait(&mut a, &mut b, "regrant reconnect", |a, b| {
        a.status().connection == Connection::Online && b.status().connection == Connection::Online
    });
    server.restart();
    wait(&mut a, &mut b, "server restart", |a, b| {
        a.status().connection == Connection::Online && b.status().connection == Connection::Online
    });
    a.retry();
    b.retry();
    wait(&mut a, &mut b, "post-restart sync", |a, b| {
        a.status().connection == Connection::Online
            && b.status().connection == Connection::Online
            && text(a) == text(b)
    });
    a.execute(vec![Operation::TextInsert {
        id: "body".into(),
        index: 0,
        text: "재시작".into(),
    }])
    .unwrap();
    wait(&mut a, &mut b, "post-restart edit", |a, b| {
        text(a) == text(b) && text(a).starts_with("재시작") && a.status().pending == 0
    });
    passed.push("서버 강제 종료·재기동·저장 문서 복구·양방향 재편집");
    // Existing production Yjs library, with credentials only through stdin.
    let end = text(&a).encode_utf16().count() as u32;
    a.text_selection("body", end, end).unwrap();
    let mut js = Command::new("node")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("examples/yjs-peer.mjs"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .unwrap();
    writeln!(
        js.stdin.as_mut().unwrap(),
        "{}",
        json!({"endpoint":api.endpoint(),"token":second.token,"canvas":canvas})
    )
    .unwrap();
    js.stdin.take();
    let stdout = BufReader::new(js.stdout.take().unwrap());
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in stdout.lines().map_while(std::result::Result::ok) {
            let _ = sender.send(line);
        }
    });
    let started = Instant::now();
    let mut yjs = false;
    while started.elapsed() < Duration::from_secs(20) {
        a.poll();
        b.poll();
        a.mark_presented();
        b.mark_presented();
        if let Ok(line) = receiver.try_recv() {
            let result: Value = serde_json::from_str(&line).unwrap();
            assert_eq!(result["ok"], true, "Yjs result");
            yjs = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    if !yjs {
        let _ = js.kill();
    }
    assert!(yjs && js.wait().unwrap().success(), "Yjs peer complete");
    wait(&mut a, &mut b, "Yjs-to-Rust", |a, b| {
        text(a) == text(b) && text(a).contains("Yjs🙂한글")
    });
    passed.push("기존 Yjs13.6.33와 Rust/Yrs0.24 상호 업데이트·문서·상대 커서 왕복");
    let source_revision = a.status().revision.clone();
    let original = text(&a);
    a.edit_text("body", &format!("{original}복원 전 변경"))
        .unwrap();
    wait(&mut a, &mut b, "before historical restore", |a, b| {
        a.status().pending == 0 && text(a) == text(b) && text(a).ends_with("복원 전 변경")
    });
    let mut administrator = DocumentSession::open(
        owner.clone(),
        &canvas,
        temporary.path().join("admin-profile"),
    )
    .unwrap();
    wait(
        &mut administrator,
        &mut a,
        "admin restore session",
        |admin, a| {
            admin.status().connection == Connection::Online
                && admin.status().role == "admin"
                && admin.status().pending == 0
                && admin.status().revision == a.status().revision
        },
    );
    let expected = administrator.status().revision.clone();
    let request = administrator
        .execute_at_revision(
            vec![Operation::Restore {
                source_revision,
                reason: "두 참여자와 검토한 원문 복원".into(),
                confirm: true,
            }],
            expected,
        )
        .unwrap();
    wait(
        &mut administrator,
        &mut a,
        "WS historical restore",
        |admin, a| {
            admin
                .command_result(&request)
                .is_some_and(|v| v["ok"] == true)
                && text(a) == original
        },
    );
    wait(&mut a, &mut b, "restore peer convergence", |a, b| {
        text(a) == text(b) && text(a) == original
    });
    administrator.undo().unwrap();
    wait(
        &mut administrator,
        &mut a,
        "restore private undo",
        |admin, a| {
            admin.status().pending == 0
                && text(admin) == text(a)
                && text(a).ends_with("복원 전 변경")
        },
    );
    passed.push(
        "관리자 단독 Restore의 실제 WS CAS·기존 저장 이력 조회·두 사용자 수렴·복원 개인 undo",
    );
    let metrics = owner.request("GET", "/api/health", None).unwrap();
    assert_eq!(metrics["ok"], true);
    let package = Path::new(env!("CARGO_MANIFEST_DIR"));
    let root = package.parent().unwrap().parent().unwrap();
    let mut source_hashes = std::collections::BTreeMap::new();
    for directory in [
        package.join("src"),
        package.join("examples"),
        package.join("examples/support"),
        root.join("crates/wa-core/src"),
    ] {
        for entry in std::fs::read_dir(directory).unwrap() {
            let path = entry.unwrap().path();
            if path.is_file() {
                source_hashes.insert(
                    path.strip_prefix(root)
                        .unwrap()
                        .to_string_lossy()
                        .into_owned(),
                    format!("{:x}", Sha256::digest(std::fs::read(path).unwrap())),
                );
            }
        }
    }
    for path in [
        package.join("Cargo.toml"),
        root.join("Cargo.toml"),
        root.join("Cargo.lock"),
        root.join("crates/wa-server/src/socket.rs"),
    ] {
        source_hashes.insert(
            path.strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            format!("{:x}", Sha256::digest(std::fs::read(path).unwrap())),
        );
    }
    let rustc = Command::new("rustc").arg("--version").output().unwrap();
    let result = json!({"date":"2026-10-22","kind":"headless-native-client-integration","command":"WA_CLIENT_EVIDENCE=... task verify:rust-client","platform":format!("{}-{}",std::env::consts::OS,std::env::consts::ARCH),"rustc":String::from_utf8_lossy(&rustc.stdout).trim(),"elapsedMs":verification_started.elapsed().as_millis(),"server":"isolated local process + fresh private profiles","serverBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(&server.binary).unwrap())),"clientBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"sourceSha256":source_hashes,"yrs":"0.24.0","yjs":"13.6.33","passed":passed,"count":passed.len(),"limitations":["egui 창·IME·실제 OS 입력 검증은 이 headless 결과에 포함하지 않음","물리 기기 분리·Linux GUI는 이 실행 범위에 포함하지 않음"]});
    if let Some(path) = artifact {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
    }
    println!("{}", serde_json::to_string_pretty(&result).unwrap());
}
