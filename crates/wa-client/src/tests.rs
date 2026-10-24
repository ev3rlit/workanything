use crate::{ApiClient, Auth, DocumentSession, User};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::json;
use wa_core::{Command, Object, Operation};

fn api() -> ApiClient {
    ApiClient::new("http://127.0.0.1:1")
        .unwrap()
        .authenticated(Auth {
            token: "private-test-credential".into(),
            user: User {
                id: "user-1".into(),
                name: "사용자".into(),
                email: "u@example.test".into(),
                server_admin: false,
            },
        })
}
fn object(text: &str) -> Object {
    Object {
        id: "note".into(),
        kind: "code".into(),
        title: "본문".into(),
        x: 0.,
        y: 0.,
        width: 200.,
        height: 120.,
        z: 0.,
        color: "#ffffff".into(),
        parent_id: None,
        text: text.into(),
        data: json!({}),
        content_version: 1,
    }
}
fn command(operations: Vec<Operation>) -> Command {
    Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: uuid::Uuid::new_v4().to_string(),
        expected_revision: None,
        operations,
    }
}
fn synced(cache: &std::path::Path, text: &str) -> DocumentSession {
    let mut session = DocumentSession::open(api(), "canvas", cache).unwrap();
    session.set_online(false);
    let (state, _, _) = wa_core::command(
        &[],
        &command(vec![Operation::Create {
            object: object(text),
        }]),
    )
    .unwrap();
    session.test_receive(json!({"type":"sync","state":STANDARD.encode(state),"role":"editor","revision":"r1","clientId":"self"})).unwrap();
    session.set_online(false);
    session
}

#[test]
fn background_storage_preserves_unicode_edits_undo_reopen_and_private_scope() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "원문🙂");
    session
        .enable_background_storage(std::sync::Arc::new(|| {}))
        .unwrap();
    for index in 0..80 {
        session
            .edit_text("note", &format!("원문🙂 편집{index}"))
            .unwrap();
    }
    assert!(!session.status().local_stored);
    session.wait_for_local_storage().unwrap();
    assert!(session.status().local_stored);
    session.undo().unwrap();
    session.wait_for_local_storage().unwrap();
    session.redo().unwrap();
    session.wait_for_local_storage().unwrap();
    let expected = session.export_state();
    drop(session);
    let restored = DocumentSession::open_offline(api(), "canvas", root.path()).unwrap();
    assert_eq!(restored.status().objects[0].text, "원문🙂 편집79");
    assert_eq!(
        wa_core::objects(&wa_core::load(&expected).unwrap()).unwrap()[0].text,
        restored.status().objects[0].text
    );
    for path in std::fs::read_dir(root.path())
        .unwrap()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension == "json")
        })
    {
        assert!(!std::fs::read_to_string(path)
            .unwrap()
            .contains("private-test-credential"));
    }
}

#[test]
fn background_storage_failure_never_claims_durable_and_can_retry() {
    let parent = tempfile::tempdir().unwrap();
    let root = parent.path().join("cache");
    let mut session = synced(&root, "safe");
    session
        .enable_background_storage(std::sync::Arc::new(|| {}))
        .unwrap();
    let saved = parent.path().join("preserved");
    std::fs::rename(&root, &saved).unwrap();
    session.edit_text("note", "기기에 보존할 편집").unwrap();
    assert!(session.wait_for_local_storage().is_err());
    session.poll();
    assert!(!session.status().local_stored);
    assert!(!session.status().local_error.is_empty());
    std::fs::rename(&saved, &root).unwrap();
    session.flush().unwrap();
    session.wait_for_local_storage().unwrap();
    assert!(session.status().local_stored);
    drop(session);
    let restored = DocumentSession::open_offline(api(), "canvas", &root).unwrap();
    assert_eq!(restored.status().objects[0].text, "기기에 보존할 편집");
}

#[test]
fn retained_limit_keeps_safe_cache_and_rejected_edit_even_when_archive_write_fails() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "");
    let path = std::fs::read_dir(root.path())
        .unwrap()
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .find(|path| path.extension().is_some_and(|ext| ext == "json"))
        .unwrap();
    let recovery = path.with_extension("recovery");
    std::fs::write(&recovery, b"existing user file must stay").unwrap();
    let mut rejected = String::new();
    let mut safe = Vec::new();
    let mut old = Vec::new();
    for index in 0..40 {
        safe = std::fs::read(&path).unwrap();
        old = session.export_state();
        let mut data = session.status().objects[0].data.clone();
        let payload = format!("{index:04}{}", "x".repeat(920_000));
        data["payload"] = json!(payload);
        let result = session.execute(vec![Operation::Patch {
            id: "note".into(),
            changes: serde_json::Map::from_iter([("data".into(), data)]),
        }]);
        if let Err(error) = result {
            assert!(error.to_string().contains("16MiB"));
            rejected = payload;
            break;
        }
    }
    assert!(!rejected.is_empty());
    assert_eq!(session.export_state(), old);
    assert_eq!(std::fs::read(&path).unwrap(), safe);
    assert!(!session.editable());
    assert!(
        session.status().local_error.contains("16MiB")
            && session.status().local_error.contains("저장 실패")
    );
    assert!(!session.status().local_stored);
    assert!(session.has_retained_recovery());
    assert_eq!(
        std::fs::read(&recovery).unwrap(),
        b"existing user file must stay"
    );
    let export = root.path().join("manual-original.ydoc");
    session.export_retained_recovery(&export).unwrap();
    let retained = std::fs::read(&export).unwrap();
    assert!(
        retained.len() > wa_core::MAX_STATE_BYTES
            && retained.len() <= wa_core::MAX_STATE_BYTES * 2 + 4096
    );
    assert!(session.status().local_stored);
    std::fs::remove_file(&recovery).unwrap();
    session.retry_retained_recovery().unwrap();
    let records = session.recovery_summaries().unwrap();
    let record = session.recovery_snapshot(&records[0].id).unwrap();
    assert_eq!(record.local_objects[0].data["payload"], rejected);
    assert!(record.local_state.len() < wa_core::MAX_STATE_BYTES);
    let raw = std::fs::read_dir(&recovery)
        .unwrap()
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .find(|path| {
            path.extension()
                .is_some_and(|extension| extension == "ydoc")
        })
        .unwrap();
    assert_eq!(std::fs::read(raw).unwrap(), retained);
    assert_eq!(std::fs::read(&path).unwrap(), safe);
    drop(session);
    let reopened = DocumentSession::open_offline(api(), "canvas", root.path()).unwrap();
    assert_eq!(reopened.export_state(), old);
    assert!(!reopened.recovery_summaries().unwrap().is_empty());
}
#[test]
fn nested_peer_map_deletion_after_local_undo_stays_serializable_and_does_not_resurrect() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "");
    let mut data = session.status().objects[0].data.clone();
    data["design"] =
        json!({"path":{"points":{"a":{"id":"a","x":10,"y":20},"b":{"id":"b","x":60,"y":70}}}});
    let (_, remote, _) = wa_core::command(
        &session.export_state(),
        &command(vec![Operation::Patch {
            id: "note".into(),
            changes: serde_json::Map::from_iter([("data".into(), data)]),
        }]),
    )
    .unwrap();
    session.test_receive(json!({"type":"update","update":STANDARD.encode(remote),"revision":"r2","actor":"other"})).unwrap();
    let baseline = session.export_state();
    let mut data = session.status().objects[0].data.clone();
    data["design"]["path"]["points"]["a"]["x"] = json!(30);
    session
        .execute(vec![Operation::Patch {
            id: "note".into(),
            changes: serde_json::Map::from_iter([("data".into(), data)]),
        }])
        .unwrap();
    session.undo().unwrap();
    let mut data = session.status().objects[0].data.clone();
    data["design"]["path"]["points"]["a"]["x"] = json!(40);
    session
        .execute(vec![Operation::Patch {
            id: "note".into(),
            changes: serde_json::Map::from_iter([("data".into(), data)]),
        }])
        .unwrap();
    let mut data = wa_core::objects(&wa_core::load(&baseline).unwrap()).unwrap()[0]
        .data
        .clone();
    data["design"]["path"]["points"]
        .as_object_mut()
        .unwrap()
        .remove("a");
    let (remote, _, _) = wa_core::command(
        &baseline,
        &command(vec![Operation::Patch {
            id: "note".into(),
            changes: serde_json::Map::from_iter([("data".into(), data)]),
        }]),
    )
    .unwrap();
    session.test_receive(json!({"type":"sync","state":STANDARD.encode(remote),"role":"editor","revision":"r3","clientId":"self"})).unwrap();
    assert!(session.status().objects[0].data["design"]["path"]["points"]
        .get("a")
        .is_none());
    session.flush().unwrap();
    wa_core::validate(&wa_core::load(&session.export_state()).unwrap()).unwrap();
    session.undo().unwrap();
    assert!(session.status().objects[0].data["design"]["path"]["points"]
        .get("a")
        .is_none());
    drop(session);
    let session = DocumentSession::open_offline(api(), "canvas", root.path()).unwrap();
    assert!(session.status().objects[0].data["design"]["path"]["points"]
        .get("a")
        .is_none());
    wa_core::validate(&wa_core::load(&session.export_state()).unwrap()).unwrap();
}
#[test]
fn unicode_splices_use_utf16_and_local_undo_keeps_remote_edits() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "가🙂나");
    let baseline = session.export_state();
    session.edit_text("note", "가🙂로컬나").unwrap();
    assert_eq!(session.status().objects[0].text, "가🙂로컬나");
    let (_, remote, _) = wa_core::command(
        &baseline,
        &command(vec![Operation::TextInsert {
            id: "note".into(),
            index: 0,
            text: "원격".into(),
        }]),
    )
    .unwrap();
    session.test_receive(json!({"type":"update","update":STANDARD.encode(remote),"revision":"r2","actor":"other"})).unwrap();
    session.undo().unwrap();
    assert_eq!(session.status().objects[0].text, "원격가🙂나");
    session.redo().unwrap();
    assert_eq!(session.status().objects[0].text, "원격가🙂로컬나");
}
#[test]
fn shared_text_edit_helper_splices_unicode_boundaries_and_keeps_unchanged_suffix() {
    let cases = [
        "",
        "a",
        "가🙂나",
        "🙂🙂",
        "e\u{301}",
        "한글\r\n끝",
        "a😎b",
        "a🙂b",
    ];
    for before in cases {
        for after in cases {
            let operations = crate::text_edit_operations("note", before, after);
            assert!(operations.len() <= 2);
            assert!(operations.iter().all(|operation| matches!(
                operation,
                Operation::TextInsert { .. } | Operation::TextDelete { .. }
            )));
            if before == after {
                assert!(operations.is_empty());
                continue;
            }
            let (state, _, _) = wa_core::command(
                &[],
                &command(vec![Operation::Create {
                    object: object(before),
                }]),
            )
            .unwrap();
            let (state, _, _) = wa_core::command(&state, &command(operations)).unwrap();
            assert_eq!(
                wa_core::objects(&wa_core::load(&state).unwrap()).unwrap()[0].text,
                after
            );
        }
    }
    let operations = crate::text_edit_operations("note", "a🙂b", "a😎b");
    assert!(matches!(
        &operations[0],
        Operation::TextDelete {
            index: 1,
            length: 2,
            ..
        }
    ));
    assert!(matches!(&operations[1],Operation::TextInsert{index:1,text,..}if text=="😎"));
}

#[test]
fn tampered_recovery_original_is_rejected_and_the_file_is_preserved() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "source");
    let baseline = session.export_state();
    session.edit_text("note", "offline original🙂").unwrap();
    let (server, _, _) = wa_core::command(
        &baseline,
        &command(vec![Operation::Delete { id: "note".into() }]),
    )
    .unwrap();
    session.test_receive(json!({"type":"sync","state":STANDARD.encode(server),"role":"editor","revision":"deleted","clientId":"self"})).unwrap();
    let summary = session.recovery_summaries().unwrap().remove(0);
    let directory = std::fs::read_dir(root.path())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.extension().is_some_and(|ext| ext == "recovery"))
        .unwrap();
    let path = directory.join(format!("{}.json", summary.id));
    let mut value: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    value["summary"]["reason"] = json!("changed");
    let altered = serde_json::to_vec(&value).unwrap();
    std::fs::write(&path, &altered).unwrap();
    assert!(session.recovery_snapshot(&summary.id).is_err());
    assert_eq!(std::fs::read(path).unwrap(), altered);
}

#[test]
fn invalid_batch_does_not_partially_modify_visible_document() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "유지");
    let before = session.export_state();
    assert!(session
        .execute(vec![
            Operation::TextInsert {
                id: "note".into(),
                index: 0,
                text: "유출 금지".into()
            },
            Operation::TextDelete {
                id: "missing".into(),
                index: 0,
                length: 1
            }
        ])
        .is_err());
    assert_eq!(session.export_state(), before);
}

#[test]
fn offline_state_survives_restart_and_profile_lock_is_exclusive() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "초기");
    session.edit_text("note", "오프라인🙂수정").unwrap();
    assert!(session.status().local_stored);
    assert!(DocumentSession::open(api(), "canvas", root.path()).is_err());
    drop(session);
    let mut restored = DocumentSession::open(api(), "canvas", root.path()).unwrap();
    restored.set_online(false);
    assert_eq!(restored.status().objects[0].text, "오프라인🙂수정");
    assert_eq!(restored.status().pending, 1);
    let json_path = std::fs::read_dir(root.path())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.extension().is_some_and(|ext| ext == "json"))
        .unwrap();
    let saved = std::fs::read_to_string(json_path).unwrap();
    assert!(!saved.contains("private-test-credential"));
    assert!(!format!("{:?}", api().auth()).contains("private-test-credential"));
}

#[test]
fn viewer_cannot_edit_and_old_sync_cannot_reinstate_composition_permissions() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "초기");
    session.test_composition_sync_then_role();
    assert_eq!(session.status().role, "viewer");
    assert!(session.edit_text("note", "권한 없음").is_err());
    session
        .test_receive(json!({"type":"error","code":"FORBIDDEN","message":"권한 회수"}))
        .unwrap();
    assert!(!session.editable());
}

#[test]
fn corrupted_cache_is_preserved_without_overwriting_original() {
    let root = tempfile::tempdir().unwrap();
    let session = synced(root.path(), "초기");
    drop(session);
    let json_path = std::fs::read_dir(root.path())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.extension().is_some_and(|ext| ext == "json"))
        .unwrap();
    std::fs::write(&json_path, b"corrupt original").unwrap();
    assert!(DocumentSession::open(api(), "canvas", root.path()).is_err());
    assert_eq!(std::fs::read(&json_path).unwrap(), b"corrupt original");
}

#[test]
fn unsafe_server_urls_and_api_path_escapes_are_rejected() {
    for endpoint in [
        "http://user:secret@example.test",
        "file:///tmp/document",
        "https://example.test/?token=secret",
        "http://192.168.1.10:4780",
        "http://example.test",
    ] {
        assert!(ApiClient::new(endpoint).is_err());
    }
    for path in [
        "https://attacker.test/api/me",
        "/api/../../secret",
        "/api/me#fragment",
    ] {
        assert!(api().request("GET", path, None).is_err());
    }
}

#[test]
fn empty_text_and_utf16_end_selection_are_valid() {
    let root = tempfile::tempdir().unwrap();
    let mut empty = synced(root.path(), "");
    empty.text_selection("note", 0, 0).unwrap();
    assert_eq!(empty.local_text_selection("note"), Some((0, 0)));
    let root = tempfile::tempdir().unwrap();
    let mut nonempty = synced(root.path(), "한🙂");
    nonempty.text_selection("note", 3, 3).unwrap();
    assert_eq!(nonempty.local_text_selection("note"), Some((3, 3)));
    assert!(nonempty.text_selection("note", 2, 2).is_err());
}

#[test]
fn own_relative_selection_tracks_multiple_remote_splices_including_end() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "가🙂나다");
    session.text_selection("note", 3, 5).unwrap();
    let mut remote = session.export_state();
    for operation in [
        Operation::TextInsert {
            id: "note".into(),
            index: 0,
            text: "앞".into(),
        },
        Operation::TextInsert {
            id: "note".into(),
            index: 4,
            text: "중".into(),
        },
        Operation::TextInsert {
            id: "note".into(),
            index: 7,
            text: "끝".into(),
        },
    ] {
        let (next, delta, _) = wa_core::command(&remote, &command(vec![operation])).unwrap();
        remote = next;
        session.test_receive(json!({"type":"update","update":STANDARD.encode(delta),"revision":"remote","actor":"other"})).unwrap();
    }
    assert_eq!(session.status().objects[0].text, "앞가🙂중나다끝");
    assert_eq!(session.local_text_selection("note"), Some((5, 8)));
    session.clear_text_selection();
    assert!(session.local_text_selection("note").is_none());
}

#[test]
fn cas_command_waits_for_correlated_ack_and_preserves_unapproved_document() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "원문");
    let state = STANDARD.encode(session.export_state());
    session
        .test_receive(
            json!({"type":"sync","state":state,"role":"editor","revision":"r1","clientId":"self"}),
        )
        .unwrap();
    let request = session
        .execute_at_revision(
            vec![Operation::Patch {
                id: "note".into(),
                changes: serde_json::Map::from_iter([("title".into(), json!("승인 요청"))]),
            }],
            "r1",
        )
        .unwrap();
    assert_eq!(session.status().pending, 1);
    assert_eq!(session.status().objects[0].title, "본문");
    assert!(session.command_result(&request).is_none());
    assert!(session
        .execute_at_revision(vec![Operation::Delete { id: "note".into() }], "r1")
        .is_err());
    session.test_receive(json!({"type":"error","requestId":request,"code":"REVISION_CONFLICT","message":"stale"})).unwrap();
    assert_eq!(session.status().pending, 0);
    assert_eq!(session.command_result(&request).unwrap()["ok"], false);
    assert_eq!(session.status().objects[0].title, "본문");
}

#[test]
fn structured_query_encodes_filter_values_without_changing_endpoint_or_headers() {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let thread = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();
        let mut bytes = Vec::new();
        let mut buffer = [0u8; 1024];
        loop {
            let length = stream.read(&mut buffer).unwrap();
            bytes.extend_from_slice(&buffer[..length]);
            if bytes.windows(4).any(|v| v == b"\r\n\r\n") {
                break;
            }
        }
        let response = b"{\"ok\":true}";
        write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",response.len()).unwrap();
        stream.write_all(response).unwrap();
        String::from_utf8(bytes).unwrap()
    });
    let client = ApiClient::new(format!("http://{address}"))
        .unwrap()
        .authenticated(api().auth().unwrap().clone());
    let response = client
        .request_query(
            "GET",
            "/api/agents/runs",
            &[("canvasId", "a&b=c"), ("name", "한글🙂 /?")],
            None,
        )
        .unwrap();
    assert_eq!(response["ok"], true);
    let request = thread.join().unwrap();
    let target = request
        .lines()
        .next()
        .unwrap()
        .split_whitespace()
        .nth(1)
        .unwrap();
    let url = url::Url::parse(&format!("http://{address}{target}")).unwrap();
    let query: std::collections::BTreeMap<_, _> = url.query_pairs().into_owned().collect();
    assert_eq!(query.len(), 2);
    assert_eq!(query["canvasId"], "a&b=c");
    assert_eq!(query["name"], "한글🙂 /?");
    assert!(request
        .to_ascii_lowercase()
        .contains("authorization: bearer private-test-credential"));
}

#[test]
fn public_snapshot_uses_ticket_header_without_account_token_query_or_redirect() {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let mut requests = Vec::new();
        for redirect in [false, true] {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(2)))
                .unwrap();
            let mut bytes = Vec::new();
            let mut buffer = [0u8; 1024];
            while !bytes.windows(4).any(|v| v == b"\r\n\r\n") {
                let length = stream.read(&mut buffer).unwrap();
                assert_ne!(length, 0);
                bytes.extend_from_slice(&buffer[..length]);
            }
            requests.push(String::from_utf8(bytes).unwrap());
            if redirect {
                write!(stream,"HTTP/1.1 302 Found\r\nLocation: http://{address}/untrusted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            } else {
                let body = br#"{"readOnly":true,"objects":[],"assets":[]}"#;
                write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();
                stream.write_all(body).unwrap();
            }
        }
        requests
    });
    let client = ApiClient::new(format!("http://{address}"))
        .unwrap()
        .authenticated(api().auth().unwrap().clone());
    assert!(client.public_snapshot("share", 0, "read-ticket").is_err());
    assert!(client.public_snapshot("share", 1, "bad\r\nheader").is_err());
    assert_eq!(
        client.public_snapshot("share", 2, "read-ticket").unwrap()["readOnly"],
        true
    );
    assert!(client.public_snapshot("share", 2, "read-ticket").is_err());
    for request in server.join().unwrap() {
        assert!(request.starts_with("GET /api/snapshots/share/versions/2/download HTTP/1.1\r\n"));
        assert!(request
            .to_ascii_lowercase()
            .contains("x-snapshot-ticket: read-ticket\r\n"));
        assert!(!request.to_ascii_lowercase().contains("authorization:"));
        assert!(!request.contains("private-test-credential"));
    }
}

#[test]
fn binary_reads_enforce_streaming_limit_without_content_length() {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();
        let mut buffer = [0u8; 1024];
        assert_ne!(stream.read(&mut buffer).unwrap(), 0);
        stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nConnection: close\r\n\r\n123456789").unwrap();
    });
    let client = ApiClient::new(format!("http://{address}")).unwrap();
    assert!(client.bytes("/api/assets/test", 8).is_err());
    server.join().unwrap();
}

#[test]
fn destructive_remote_sync_archives_offline_original_and_survives_profile_reopen() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "기준");
    let baseline = session.export_state();
    session.edit_text("note", "기기에만남은한국어🙂").unwrap();
    let local = session.export_state();
    let (server, _, _) = wa_core::command(
        &baseline,
        &command(vec![Operation::Delete { id: "note".into() }]),
    )
    .unwrap();
    session.test_receive(json!({"type":"sync","state":STANDARD.encode(&server),"role":"editor","revision":"remote-delete","clientId":"self"})).unwrap();
    assert!(session.status().objects.is_empty());
    let summaries = session.recovery_summaries().unwrap();
    assert_eq!(summaries.len(), 1);
    let archived = session.recovery_snapshot(&summaries[0].id).unwrap();
    assert_eq!(archived.local_state, local);
    assert_eq!(archived.local_objects[0].text, "기기에만남은한국어🙂");
    assert!(archived.server_objects.is_empty());
    let id = summaries[0].id.clone();
    let reader = session.recovery_reader().unwrap();
    assert_eq!(
        std::thread::spawn(move || reader.snapshot(&id).unwrap().local_objects[0].text.clone())
            .join()
            .unwrap(),
        "기기에만남은한국어🙂"
    );
    drop(session);
    let mut reopened = DocumentSession::open(api(), "canvas", root.path()).unwrap();
    reopened.set_online(false);
    assert_eq!(reopened.recovery_summaries().unwrap().len(), 1);
    assert_eq!(
        reopened
            .recovery_snapshot(&summaries[0].id)
            .unwrap()
            .local_state,
        local
    );
    assert!(reopened.recovery_snapshot("../private").is_err());
}

#[test]
fn invalid_concurrent_parent_cycle_preserves_original_and_requires_explicit_server_choice() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "기준");
    let mut a = object("A");
    a.id = "a".into();
    let mut b = object("B");
    b.id = "b".into();
    session
        .execute(vec![
            Operation::Create { object: a },
            Operation::Create { object: b },
        ])
        .unwrap();
    let state = session.export_state();
    session.test_receive(json!({"type":"sync","state":STANDARD.encode(&state),"role":"editor","revision":"base","clientId":"self"})).unwrap();
    session.set_online(false);
    session
        .execute(vec![Operation::Patch {
            id: "a".into(),
            changes: serde_json::Map::from_iter([("parentId".into(), json!("b"))]),
        }])
        .unwrap();
    let local = session.export_state();
    let (server, _, _) = wa_core::command(
        &state,
        &command(vec![Operation::Patch {
            id: "b".into(),
            changes: serde_json::Map::from_iter([("parentId".into(), json!("a"))]),
        }]),
    )
    .unwrap();
    assert!(session.test_receive(json!({"type":"sync","state":STANDARD.encode(&server),"role":"editor","revision":"remote-parent","clientId":"self"})).is_err());
    assert_eq!(session.export_state(), local);
    let summaries = session.recovery_summaries().unwrap();
    assert_eq!(summaries.len(), 1);
    let snapshot = session.recovery_snapshot(&summaries[0].id).unwrap();
    assert_eq!(snapshot.local_state, local);
    assert_eq!(snapshot.server_state, server);
    session.use_server_recovery(&summaries[0].id).unwrap();
    assert_eq!(session.status().pending, 0);
    assert!(session
        .status()
        .objects
        .iter()
        .find(|object| object.id == "a")
        .unwrap()
        .parent_id
        .is_none());
    assert_eq!(
        session
            .status()
            .objects
            .iter()
            .find(|object| object.id == "b")
            .unwrap()
            .parent_id
            .as_deref(),
        Some("a")
    );
    assert_eq!(
        session
            .recovery_snapshot(&summaries[0].id)
            .unwrap()
            .local_state,
        local
    );
}

#[test]
fn plugin_metadata_notifications_do_not_modify_the_document() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "유지");
    let before = session.export_state();
    let generation = session.status().metadata_generation;
    session.test_receive(json!({"type":"plugins"})).unwrap();
    assert_eq!(session.status().metadata_generation, generation + 1);
    assert_eq!(session.export_state(), before);
}

#[test]
fn remote_kind_replacement_keeps_unsent_old_kind_in_private_recovery() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "원래코드");
    let baseline = session.export_state();
    session.edit_text("note", "미전송코드🙂").unwrap();
    let mut replacement = object("새종류서버원문");
    replacement.kind = "sticky".into();
    let (server, _, _) = wa_core::command(
        &baseline,
        &command(vec![
            Operation::Delete { id: "note".into() },
            Operation::Create {
                object: replacement,
            },
        ]),
    )
    .unwrap();
    session.test_receive(json!({"type":"update","update":STANDARD.encode(&server),"revision":"kind-new","actor":"other"})).unwrap();
    assert_eq!(session.status().objects[0].kind, "sticky");
    assert_eq!(session.status().objects[0].text, "새종류서버원문");
    let summary = session.recovery_summaries().unwrap().remove(0);
    let snapshot = session.recovery_snapshot(&summary.id).unwrap();
    assert_eq!(snapshot.local_objects[0].kind, "code");
    assert_eq!(snapshot.local_objects[0].text, "미전송코드🙂");
    assert_eq!(snapshot.server_objects[0].kind, "sticky");
}

#[test]
fn opening_offline_never_makes_a_transient_network_connection() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let api = ApiClient::new(format!("http://{}", listener.local_addr().unwrap()))
        .unwrap()
        .authenticated(api().auth().unwrap().clone());
    let root = tempfile::tempdir().unwrap();
    let mut session = DocumentSession::open_offline(api, "canvas", root.path()).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(150));
    session.poll();
    assert_eq!(session.status().connection, crate::Connection::Offline);
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[test]
fn restore_cas_requires_admin_explicit_confirmation_reason_and_single_operation() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "원문");
    let state = STANDARD.encode(session.export_state());
    session
        .test_receive(
            json!({"type":"sync","state":state,"role":"editor","revision":"r1","clientId":"self"}),
        )
        .unwrap();
    let restore = |confirm, reason: &str| Operation::Restore {
        source_revision: "history-id".into(),
        reason: reason.into(),
        confirm,
    };
    assert!(session
        .execute_at_revision(vec![restore(true, "검토한 복원")], "r1")
        .is_err());
    session
        .test_receive(json!({"type":"role","role":"admin"}))
        .unwrap();
    assert!(session
        .execute_at_revision(vec![restore(false, "검토한 복원")], "r1")
        .is_err());
    assert!(session
        .execute_at_revision(vec![restore(true, "  ")], "r1")
        .is_err());
    assert!(session
        .execute_at_revision(
            vec![
                restore(true, "검토한 복원"),
                Operation::Delete { id: "note".into() }
            ],
            "r1"
        )
        .is_err());
    let request = session
        .execute_at_revision(vec![restore(true, "검토한 복원")], "r1")
        .unwrap();
    assert!(session.command_result(&request).is_none());
    assert_eq!(session.status().objects[0].text, "원문");
}

#[test]
fn large_import_is_one_personal_undo_and_late_chunk_failure_is_atomic() {
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "원문");
    let objects: Vec<_> = (0..1001)
        .map(|i| {
            let mut item = object("");
            item.id = format!("import-{i}");
            item
        })
        .collect();
    session.import_objects(objects.clone()).unwrap();
    assert_eq!(session.status().objects.len(), 1002);
    assert_eq!(session.status().pending, 1);
    session.undo().unwrap();
    assert_eq!(session.status().objects.len(), 1);
    assert_eq!(session.status().objects[0].text, "원문");
    session.redo().unwrap();
    assert_eq!(session.status().objects.len(), 1002);
    let root = tempfile::tempdir().unwrap();
    let mut session = synced(root.path(), "원문");
    let before = session.export_state();
    let mut invalid = objects;
    invalid[1000].id = "note".into();
    assert!(session.import_objects(invalid).is_err());
    assert_eq!(session.export_state(), before);
    assert_eq!(session.status().pending, 0);
}

#[test]
fn fresh_sync_with_existing_delete_set_has_no_unpublished_local_update() {
    let created = wa_core::command(
        &[],
        &command(vec![Operation::Create {
            object: object("지움"),
        }]),
    )
    .unwrap()
    .0;
    let deleted = wa_core::command(
        &created,
        &command(vec![Operation::TextDelete {
            id: "note".into(),
            index: 0,
            length: 2,
        }]),
    )
    .unwrap()
    .0;
    let root = tempfile::tempdir().unwrap();
    let mut session = DocumentSession::open(api(), "canvas", root.path()).unwrap();
    session.set_online(false);
    session.test_receive(json!({"type":"sync","state":STANDARD.encode(deleted),"role":"editor","revision":"deleted","clientId":"self"})).unwrap();
    assert_eq!(session.status().pending, 0);
}
