use super::*;
use crate::store::ApplyRequest;
use yrs::updates::decoder::Decode;
use yrs::{Map, Out, ReadTxn, Transact, UndoManager};

struct Fixture {
    root: PathBuf,
    s: Store,
    a: String,
    b: String,
    viewer: String,
    canvas: String,
    project: String,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("wa-review-snapshots-{}", store::id()));
        std::fs::create_dir_all(&root).unwrap();
        let mut s = Store::open(&root.join("db.sqlite")).unwrap();
        let register = |email, name| {
            s.register(email, name, "fixture-password-123").unwrap()["user"]["id"]
                .as_str()
                .unwrap()
                .to_owned()
        };
        let a = register("a@snapshot.test", "Alice");
        let b = register("b@snapshot.test", "Bob");
        let viewer = register("v@snapshot.test", "Viewer");
        let project = s.create_project(&a, "Review snapshot").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        s.member(&a, &project, "b@snapshot.test", "editor").unwrap();
        s.member(&a, &project, "v@snapshot.test", "viewer").unwrap();
        let canvas = s.create_canvas(&a, &project, "Shared").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        Self {
            root,
            s,
            a,
            b,
            viewer,
            canvas,
            project,
        }
    }
    fn state(&self) -> Value {
        self.s.canvas(&self.a, &self.canvas).unwrap()
    }
    fn bytes(&self) -> Vec<u8> {
        STANDARD
            .decode(self.state()["state"].as_str().unwrap())
            .unwrap()
    }
    fn cmd(&mut self, actor: &str, ops: Value) -> ApiResult<(Value, Option<Value>)> {
        let command:Command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":store::id(),"expectedRevision":self.state()["revision"],"operations":ops})).unwrap();
        self.command(actor, &command)
    }
    fn command(&mut self, actor: &str, cmd: &Command) -> ApiResult<(Value, Option<Value>)> {
        self.s.apply(
            actor,
            &self.canvas,
            ApplyRequest {
                key: &cmd.idempotency_key,
                payload: &serde_json::to_value(cmd).unwrap(),
                expected: cmd.expected_revision.as_deref(),
                command: Some(cmd),
                update: None,
            },
        )
    }
    fn update(&mut self, actor: &str, bytes: &[u8]) -> ApiResult<(Value, Option<Value>)> {
        self.s.apply(
            actor,
            &self.canvas,
            ApplyRequest {
                key: &store::id(),
                payload: &json!({"update":STANDARD.encode(bytes)}),
                expected: None,
                command: None,
                update: Some(bytes),
            },
        )
    }
    fn create(&mut self) {
        let a = self.a.clone();
        self.cmd(&a,json!([{"type":"create","object":{"id":"o","kind":"decision","x":0,"y":0,"width":300,"height":200,"text":"검토","data":{"review":{"namespace":wa_core::REVIEW_NAMESPACE,"votes":{},"comments":{},"options":{"yes":{"id":"yes","title":"채택","order":0}}}}}}])).unwrap();
    }
    fn patch(&mut self, actor: &str, data: Value) -> ApiResult<(Value, Option<Value>)> {
        self.cmd(
            actor,
            json!([{"type":"patch","id":"o","changes":{"data":data}}]),
        )
    }
    fn data(&self) -> Value {
        self.state()["objects"][0]["data"].clone()
    }
    fn restore(&mut self, actor: &str, revision: &str) -> ApiResult<(Value, Option<Value>)> {
        self.cmd(actor,json!([{"type":"restore","sourceRevision":revision,"reason":"검토 후 복원","confirm":true}]))
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
fn receive(doc: &yrs::Doc, event: &Value, origin: &str) {
    doc.transact_mut_with(origin)
        .apply_update(
            yrs::Update::decode_v1(&STANDARD.decode(event["update"].as_str().unwrap()).unwrap())
                .unwrap(),
        )
        .unwrap();
}
fn nested(doc: &yrs::Doc, path: &[&str]) -> yrs::MapRef {
    let txn = doc.transact();
    let mut map = txn.get_map("objects").unwrap();
    for key in path {
        let Some(Out::YMap(child)) = map.get(&txn, key) else {
            panic!("shared map missing {key}")
        };
        map = child;
    }
    map
}
fn comment(id: &str, author: &str, name: &str) -> Value {
    json!({"id":id,"authorId":author,"authorName":name,"text":"검토 의견","anchor":{"kind":"object"},"createdAt":"2026-10-21T00:00:00.000Z"})
}

#[test]
fn votes_comments_reject_impersonation_and_preserve_independent_peer_undo() {
    let mut f = Fixture::new();
    f.create();
    let a = f.a.clone();
    let b = f.b.clone();
    let da = wa_core::load(&f.bytes()).unwrap();
    let db = wa_core::load(&f.bytes()).unwrap();
    let root = da.get_or_insert_map("objects");
    let mut undo: UndoManager = UndoManager::new(&da, &root);
    let va = nested(&da, &["o", "data", "review", "votes"]);
    let vb = nested(&db, &["o", "data", "review", "votes"]);
    let sa = wa_core::vector(&da);
    va.insert(&mut da.transact_mut(), a.clone(), "yes");
    let delta = wa_core::diff(&da, &sa);
    let ea = f.update(&a, &delta).unwrap().1.unwrap();
    let sb = wa_core::vector(&db);
    vb.insert(&mut db.transact_mut(), b.clone(), "yes");
    let delta = wa_core::diff(&db, &sb);
    let eb = f.update(&b, &delta).unwrap().1.unwrap();
    receive(&da, &eb, "remote");
    receive(&db, &ea, "remote");
    assert_eq!(
        wa_core::objects(&da).unwrap()[0].data,
        wa_core::objects(&db).unwrap()[0].data
    );
    let sa = wa_core::vector(&da);
    assert!(undo.undo_blocking());
    let event = f.update(&a, &wa_core::diff(&da, &sa)).unwrap().1.unwrap();
    receive(&db, &event, "remote");
    assert!(f.data()["review"]["votes"].get(&a).is_none());
    assert_eq!(f.data()["review"]["votes"][&b], "yes");
    let mut data = f.data();
    data["review"]["votes"][&b] = json!("no");
    assert_eq!(f.patch(&a, data).unwrap_err().code, "REVIEW_AUTHORSHIP");
    let mut data = f.data();
    data["review"]["comments"]["forged"] = comment("forged", &b, "Bob");
    assert!(f.patch(&a, data).is_err());
    let mut data = f.data();
    data["review"]["comments"]["c"] = comment("c", &b, "Bob");
    f.patch(&b, data).unwrap();
    let mut data = f.data();
    data["review"]["comments"]["c"]["text"] = json!("forged edit");
    assert!(f.patch(&a, data).is_err());
    let mut data = f.data();
    data["review"]["comments"]
        .as_object_mut()
        .unwrap()
        .remove("c");
    assert!(f.patch(&a, data).is_err());
    let saved = f.state()["objects"][0].clone();
    f.cmd(&a, json!([{"type":"delete","id":"o"}])).unwrap();
    let mut forged = saved.clone();
    forged["data"]["review"]["comments"]["c"]["text"] = json!("not the original");
    assert!(f
        .cmd(&a, json!([{"type":"create","object":forged}]))
        .is_err());
    let mut forged = saved.clone();
    forged["title"] = json!("different object with copied authorship");
    assert!(f
        .cmd(&a, json!([{"type":"create","object":forged}]))
        .is_err());
    f.cmd(&a, json!([{"type":"create","object":saved}]))
        .unwrap();
    assert_eq!(f.data()["review"]["comments"]["c"]["authorId"], b);
}
#[test]
fn restore_is_admin_confirmed_atomic_fresh_crdt_and_undo_preserves_later_peer_review() {
    let mut f = Fixture::new();
    f.create();
    let a = f.a.clone();
    let b = f.b.clone();
    let initial = f.state()["revision"].as_str().unwrap().to_owned();
    let mut data = f.data();
    data["review"]["comments"]["c"] = comment("c", &b, "Bob");
    f.patch(&b, data).unwrap();
    f.cmd(&a, json!([{"type":"patch","id":"o","changes":{"x":99}}]))
        .unwrap();
    let current = f.bytes();
    let da = wa_core::load(&current).unwrap();
    let db = wa_core::load(&current).unwrap();
    let root = da.get_or_insert_map("objects");
    let mut undo: UndoManager = UndoManager::new(&da, &root);
    undo.include_origin("restore");
    assert_eq!(
        f.restore(&f.viewer.clone(), &initial).unwrap_err().code,
        "NOT_AUTHORIZED"
    );
    assert_eq!(f.restore(&b, &initial).unwrap_err().code, "NOT_AUTHORIZED");
    let stale:Command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"stale","expectedRevision":initial,"operations":[{"type":"restore","sourceRevision":initial,"reason":"old preview","confirm":true}]})).unwrap();
    assert_eq!(f.command(&a, &stale).unwrap_err().code, "REVISION_CONFLICT");
    let mut unconfirmed = stale.clone();
    unconfirmed.expected_revision = f.state()["revision"].as_str().map(str::to_owned);
    unconfirmed.operations = vec![Operation::Restore {
        source_revision: initial.clone(),
        reason: "preview only".into(),
        confirm: false,
    }];
    assert!(f.command(&a, &unconfirmed).is_err());
    let event = f.restore(&a, &initial).unwrap().1.unwrap();
    receive(&da, &event, "restore");
    receive(&db, &event, "remote");
    assert_eq!(wa_core::objects(&da).unwrap()[0].x, 0.0);
    assert_eq!(wa_core::objects(&db).unwrap()[0].x, 0.0);
    // A live peer sending its pre-restore state cannot cancel the new restore operation.
    assert_eq!(wa_core::merge(&f.bytes(), &current).unwrap().1[0].x, 0.0);
    let mut data = f.data();
    data["review"]["comments"]["later"] = comment("later", &b, "Bob");
    let later = f.patch(&b, data).unwrap().1.unwrap();
    receive(&da, &later, "remote");
    let sv = wa_core::vector(&da);
    assert!(undo.undo_blocking());
    f.update(&a, &wa_core::diff(&da, &sv)).unwrap();
    assert_eq!(f.state()["objects"][0]["x"].as_f64(), Some(99.0));
    assert_eq!(f.data()["review"]["comments"]["c"]["authorId"], b);
    assert!(f.data()["review"]["comments"].get("later").is_some());
    let reason: String =
        f.s.db
            .query_row(
                "SELECT reason FROM history WHERE canvas_id=? AND reason LIKE 'restore %'",
                [&f.canvas],
                |r| r.get(0),
            )
            .unwrap();
    assert!(reason.contains("검토 후 복원"));
    f.s.db
        .execute(
            "UPDATE members SET role='editor' WHERE project_id=? AND user_id=?",
            params![f.project, a],
        )
        .unwrap();
    let mut data = f.data();
    data["review"]["comments"]
        .as_object_mut()
        .unwrap()
        .remove("c");
    assert_eq!(f.patch(&a, data).unwrap_err().code, "REVIEW_AUTHORSHIP");
}
#[test]
fn snapshot_generations_assets_tickets_acl_and_database_backup_are_immutable() {
    let mut f = Fixture::new();
    f.create();
    let a = f.a.clone();
    let asset = store::id();
    f.s.db
        .execute(
            "INSERT INTO assets VALUES(?,?,?,?,?,?)",
            params![
                asset,
                f.project,
                "local.txt",
                "text/plain",
                b"original bytes".as_slice(),
                store::now()
            ],
        )
        .unwrap();
    let mut data = f.data();
    data["source"] = json!(format!("/api/assets/{asset}"));
    f.patch(&a, data).unwrap();
    assert!(create(&mut f.s, &f.viewer, &f.canvas, None, "ticket", None).is_err());
    let publication = create(&mut f.s, &a, &f.canvas, None, "ticket", Some("고정 검토본")).unwrap();
    let id = publication["snapshot"]["id"].as_str().unwrap();
    let ticket = publication["ticket"].as_str().unwrap();
    let mut headers = HeaderMap::new();
    headers.insert("X-Snapshot-Ticket", HeaderValue::from_str(ticket).unwrap());
    let old = version(&f.s, &headers, id, 1, true).unwrap();
    assert_eq!(
        old["assets"][0]["base64"],
        STANDARD.encode(b"original bytes")
    );
    assert!(version(&f.s, &HeaderMap::new(), id, 1, false).is_err());
    let member_snapshot = create(&mut f.s, &a, &f.canvas, None, "members", None).unwrap();
    let member_id = member_snapshot["snapshot"]["id"].as_str().unwrap();
    let viewer_login =
        f.s.login("v@snapshot.test", "fixture-password-123")
            .unwrap();
    let mut member_headers = HeaderMap::new();
    member_headers.insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&format!(
            "Bearer {}",
            viewer_login["token"].as_str().unwrap()
        ))
        .unwrap(),
    );
    assert!(version(&f.s, &member_headers, member_id, 1, false).is_ok());
    f.s.member(&a, &f.project, "v@snapshot.test", "none")
        .unwrap();
    assert!(version(&f.s, &member_headers, member_id, 1, false).is_err());
    // Ticket access remains explicitly independent of membership until revoke/rotation.
    assert!(version(&f.s, &headers, id, 1, false).is_ok());
    f.cmd(
        &a,
        json!([{"type":"patch","id":"o","changes":{"title":"new live document"}}]),
    )
    .unwrap();
    f.s.db
        .execute(
            "UPDATE assets SET bytes=? WHERE id=?",
            params![b"modified bytes".as_slice(), asset],
        )
        .unwrap();
    advance(&mut f.s, &a, id, 1, None, None).unwrap();
    assert!(advance(&mut f.s, &a, id, 1, None, None).is_err());
    assert_eq!(version(&f.s, &headers, id, 1, true).unwrap(), old);
    assert_eq!(
        version(&f.s, &headers, id, 2, true).unwrap()["objects"][0]["title"],
        "new live document"
    );
    let backup = f.root.join("backup.sqlite");
    backup_database(&f.s.db, &backup).unwrap();
    let restored = Store::open(&backup).unwrap();
    assert_eq!(version(&restored, &headers, id, 1, true).unwrap(), old);
    f.s.db
        .execute(
            "UPDATE snapshot_heads SET revoked=1,ticket_hash=NULL WHERE id=?",
            [id],
        )
        .unwrap();
    assert!(version(&f.s, &headers, id, 1, false).is_err());
    assert_eq!(
        version(&restored, &headers, id, 1, false).unwrap()["snapshot"]["generation"],
        1
    );
}

#[test]
fn imported_authorship_is_literal_read_only_and_legacy_review_fields_are_preserved() {
    let mut f = Fixture::new();
    let a = f.a.clone();
    let b = f.b.clone();
    let imported = json!({"votes":{&b:"yes"},"comments":{"claim":comment("claim",&b,"Bob")}});
    f.cmd(&a,json!([{"type":"create","object":{"id":"o","kind":"sticky","x":0,"y":0,"width":200,"height":100,"data":{"review":{"namespace":wa_core::REVIEW_NAMESPACE,"votes":{},"comments":{},"imported":imported}}}}])).unwrap();
    assert_eq!(f.data()["review"]["imported"], imported);
    assert_eq!(
        f.s.db
            .query_row("SELECT count(*) FROM review_authors", [], |r| r
                .get::<_, u32>(0))
            .unwrap(),
        0
    );
    let mut data = f.data();
    data["review"]["imported"]["comments"]["claim"]["text"] = json!("rewritten original");
    assert!(f.patch(&a, data).is_err());
    let mut data = f.data();
    data["review"]["comments"]["claim"] = comment("claim", &b, "Bob");
    assert!(f.patch(&a, data).is_err());
    f.cmd(&a,json!([{"type":"create","object":{"id":"legacy","kind":"sticky","x":0,"y":0,"width":200,"height":100,"data":{"review":{"custom":"extension literal"}}}}])).unwrap();
    let legacy = f.state()["objects"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] == "legacy")
        .unwrap()
        .clone();
    assert_eq!(
        legacy["data"]["review"],
        json!({"custom":"extension literal"})
    );
}
